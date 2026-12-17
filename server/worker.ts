// Сервер TaskBoard на Cloudflare Worker + D1: акаунти з паролями, сесії й журнал подій команди.
//
// Пароль на сервер не надходить: браузер перетворює його на ключ PBKDF2 (600 000 ітерацій),
// а тут зберігається лише SHA-256(сіль + ключ). Тож навіть витік бази не дає підбирати паролі швидко.
// Кожну подію сервер приймає лише від її автора (actor = логін сесії).
// Копія журналу й аркуш «Задачі» щохвилини йдуть у Google Таблицю через Apps Script (cron).
//
//   GET  /health                       — чи живий і чи вже є акаунти
//   POST /setup     {login,key}        — перший акаунт (Admin), лише поки акаунтів немає
//   POST /login     {login,key}        — вхід → {token, login, admin, mustChange}
//   POST /logout                       — завершити цю сесію
//   POST /password  {key}              — змінити свій пароль (інші сесії закриваються)
//   POST /sync      {events,since}     — відправити свої події й отримати нові з номером > since
//   POST /snapshot  {rows}             — рядки аркуша «Задачі» (копія в Google Таблицю)
//   GET  /accounts                     — (Admin) список акаунтів
//   POST /accounts  {login,key,admin?,password?,temporary?} — (Admin) створити акаунт або задати пароль
//   DELETE /accounts/<login>           — (Admin) видалити акаунт

export interface D1Result<T> {
  results: T[];
}
export interface D1Statement {
  bind(...values: unknown[]): D1Statement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run(): Promise<unknown>;
}
export interface D1Database {
  prepare(sql: string): D1Statement;
  batch(statements: D1Statement[]): Promise<unknown[]>;
  exec(sql: string): Promise<unknown>;
}
export interface Env {
  DB: D1Database;
  /** Сайти, яким дозволено звертатися (через кому). */
  ALLOWED_ORIGINS?: string;
  /** Apps Script копії в Google Таблицю (необовʼязково). */
  MIRROR_URL?: string;
  MIRROR_SECRET?: string;
}
interface Ctx {
  waitUntil(p: Promise<unknown>): void;
}

const LOGIN_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const KEY_RE = /^[0-9a-f]{64}$/;
const SESSION_DAYS = 180;
const MAX_FAILS = 5;
const LOCK_MS = 10 * 60_000;
const MAX_EVENTS = 500;
const MAX_EVENT_BYTES = 64 * 1024;
const PAGE = 1000;
const MIRROR_BATCH = 2000;
/** Довге опитування: тримаємо запит до стількох секунд, перевіряючи нові події раз на секунду. */
const MAX_WAIT_S = 20;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (login TEXT PRIMARY KEY, salt TEXT NOT NULL, hash TEXT NOT NULL, admin INTEGER NOT NULL DEFAULT 0, must_change INTEGER NOT NULL DEFAULT 1, created INTEGER NOT NULL, last_seen INTEGER, password TEXT);
CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, login TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS sessions_login ON sessions(login);
CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, actor TEXT NOT NULL, ts INTEGER NOT NULL, type TEXT NOT NULL, body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS attempts (login TEXT PRIMARY KEY, fails INTEGER NOT NULL, until INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
`;
let schemaReady = false;
async function ensureSchema(db: D1Database): Promise<void> {
  if (schemaReady) return;
  // D1 exec виконує запити, розділені новими рядками (кожен — в одному рядку)
  await db.exec(SCHEMA.trim());
  // Пароль, який бачить Admin (додано пізніше — для старих баз додаємо стовпець)
  try {
    await db.exec('ALTER TABLE users ADD COLUMN password TEXT');
  } catch {
    // стовпець уже є
  }
  schemaReady = true;
}
/** Для тестів: нова база — нова перевірка схеми. */
export function resetSchemaFlag(): void {
  schemaReady = false;
}

const hex = (buf: ArrayBuffer | Uint8Array) =>
  [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
async function sha256(s: string): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
}
function randomHex(bytes: number): string {
  const b = new Uint8Array(bytes);
  crypto.getRandomValues(b);
  return hex(b);
}
/** Порівняння без витоку часу. */
function same(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

let sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** Для тестів: без справжнього очікування. */
export function setSleep(fn: (ms: number) => Promise<void>): void {
  sleep = fn;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function corsHeaders(req: Request, env: Env): Record<string, string> {
  const origin = req.headers.get('Origin') ?? '';
  const allowed = (env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
  return {
    'Access-Control-Allow-Origin': allowed.includes(origin) ? origin : (allowed[0] ?? 'null'),
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function json(body: unknown, req: Request, env: Env, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...corsHeaders(req, env),
    },
  });
}

async function body<T>(req: Request): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    throw new HttpError(400, 'bad-json');
  }
}

interface Session {
  login: string;
  admin: boolean;
  mustChange: boolean;
}

async function auth(req: Request, env: Env): Promise<Session> {
  const m = /^Bearer ([0-9a-f]{64})$/.exec(req.headers.get('Authorization') ?? '');
  if (!m) throw new HttpError(401, 'auth');
  const row = await env.DB.prepare(
    `SELECT u.login AS login, u.admin AS admin, u.must_change AS must_change, s.expires AS expires
     FROM sessions s JOIN users u ON u.login = s.login WHERE s.hash = ?`,
  )
    .bind(await sha256(m[1]!))
    .first<{ login: string; admin: number; must_change: number; expires: number }>();
  if (!row || row.expires < Date.now()) throw new HttpError(401, 'auth');
  return { login: row.login, admin: !!row.admin, mustChange: !!row.must_change };
}

async function newSession(env: Env, login: string): Promise<string> {
  const token = randomHex(32);
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO sessions (hash, login, created, expires) VALUES (?, ?, ?, ?)').bind(
      await sha256(token),
      login,
      now,
      now + SESSION_DAYS * 86_400_000,
    ),
    env.DB.prepare('UPDATE users SET last_seen = ? WHERE login = ?').bind(now, login),
    // Прострочені сесії прибираємо принагідно
    env.DB.prepare('DELETE FROM sessions WHERE expires < ?').bind(now),
  ]);
  return token;
}

function credentials(b: { login?: unknown; key?: unknown }): { login: string; key: string } {
  const login = typeof b.login === 'string' ? b.login.trim().toLowerCase() : '';
  const key = typeof b.key === 'string' ? b.key : '';
  if (!LOGIN_RE.test(login)) throw new HttpError(400, 'bad-login');
  if (!KEY_RE.test(key)) throw new HttpError(400, 'bad-key');
  return { login, key };
}

/** Пароль, який показується Admin у списку учасників (необовʼязковий). */
function visiblePassword(b: { password?: unknown }): string | null {
  return typeof b.password === 'string' && b.password.length > 0 && b.password.length <= 200
    ? b.password
    : null;
}

async function userCount(env: Env): Promise<number> {
  return (await env.DB.prepare('SELECT COUNT(*) AS n FROM users').first<{ n: number }>())?.n ?? 0;
}

async function setPassword(env: Env, login: string, key: string): Promise<D1Statement> {
  const salt = randomHex(16);
  return env.DB.prepare('UPDATE users SET salt = ?, hash = ? WHERE login = ?').bind(
    salt,
    await sha256(salt + key),
    login,
  );
}

async function setup(req: Request, env: Env): Promise<Response> {
  const b = await body<{ login?: unknown; key?: unknown; password?: unknown }>(req);
  const { login, key } = credentials(b);
  if ((await userCount(env)) > 0) throw new HttpError(409, 'already-set-up');
  const salt = randomHex(16);
  await env.DB.prepare(
    'INSERT INTO users (login, salt, hash, admin, must_change, created, password) VALUES (?, ?, ?, 1, 0, ?, ?)',
  )
    .bind(login, salt, await sha256(salt + key), Date.now(), visiblePassword(b))
    .run();
  return json({ token: await newSession(env, login), login, admin: true, mustChange: false }, req, env);
}

async function login(req: Request, env: Env): Promise<Response> {
  const { login, key } = credentials(await body(req));
  const now = Date.now();
  const lock = await env.DB.prepare('SELECT fails, until FROM attempts WHERE login = ?')
    .bind(login)
    .first<{ fails: number; until: number }>();
  if (lock && lock.fails >= MAX_FAILS && lock.until > now) throw new HttpError(429, 'locked');
  const user = await env.DB.prepare('SELECT salt, hash, admin, must_change FROM users WHERE login = ?')
    .bind(login)
    .first<{ salt: string; hash: string; admin: number; must_change: number }>();
  // Хеш рахуємо завжди — щоб за часом відповіді не можна було дізнатися, чи існує логін
  const got = await sha256((user?.salt ?? '0'.repeat(32)) + key);
  if (!user || !same(got, user.hash)) {
    const fails = lock && lock.until > now ? lock.fails + 1 : 1;
    await env.DB.prepare(
      'INSERT INTO attempts (login, fails, until) VALUES (?, ?, ?) ON CONFLICT(login) DO UPDATE SET fails = excluded.fails, until = excluded.until',
    )
      .bind(login, fails, now + LOCK_MS)
      .run();
    throw new HttpError(401, 'wrong-password');
  }
  await env.DB.prepare('DELETE FROM attempts WHERE login = ?').bind(login).run();
  return json(
    { token: await newSession(env, login), login, admin: !!user.admin, mustChange: !!user.must_change },
    req,
    env,
  );
}

async function changePassword(req: Request, env: Env, s: Session): Promise<Response> {
  const b = await body<{ key?: unknown; password?: unknown }>(req);
  const { key } = credentials({ login: s.login, key: b.key });
  await env.DB.batch([
    await setPassword(env, s.login, key),
    env.DB.prepare('UPDATE users SET must_change = 0, password = ? WHERE login = ?').bind(
      visiblePassword(b),
      s.login,
    ),
    env.DB.prepare('DELETE FROM sessions WHERE login = ?').bind(s.login),
  ]);
  return json({ token: await newSession(env, s.login), mustChange: false }, req, env);
}

interface IncomingEvent {
  id?: unknown;
  actor?: unknown;
  ts?: unknown;
  type?: unknown;
}

async function sync(req: Request, env: Env, s: Session): Promise<Response> {
  const b = await body<{ events?: unknown; since?: unknown; wait?: unknown }>(req);
  const events = Array.isArray(b.events) ? (b.events as IncomingEvent[]) : [];
  const since = typeof b.since === 'number' && b.since >= 0 ? Math.floor(b.since) : 0;
  if (events.length > MAX_EVENTS) throw new HttpError(413, 'too-many-events');
  const inserts: D1Statement[] = [];
  let rejected = 0;
  for (const e of events) {
    const text = JSON.stringify(e);
    const ok =
      e &&
      typeof e === 'object' &&
      typeof e.id === 'string' &&
      e.id.length > 0 &&
      e.id.length <= 100 &&
      e.actor === s.login && // лише власні події
      typeof e.ts === 'number' &&
      typeof e.type === 'string' &&
      e.type.length <= 64 &&
      text.length <= MAX_EVENT_BYTES;
    if (!ok) {
      rejected++;
      continue;
    }
    inserts.push(
      env.DB.prepare('INSERT OR IGNORE INTO events (id, actor, ts, type, body) VALUES (?, ?, ?, ?, ?)').bind(
        e.id,
        s.login,
        e.ts,
        e.type,
        text,
      ),
    );
  }
  if (inserts.length) await env.DB.batch(inserts);
  // Нічого не надіслали й нічого нового — чекаємо змін (людина отримає їх майже миттєво)
  const wait = typeof b.wait === 'number' ? Math.min(MAX_WAIT_S, Math.max(0, Math.floor(b.wait))) : 0;
  if (wait && !inserts.length) {
    const newer = env.DB.prepare('SELECT seq FROM events WHERE seq > ? LIMIT 1').bind(since);
    for (let i = 0; i < wait && !(await newer.first()); i++) await sleep(1000);
  }
  const rows = (
    await env.DB.prepare('SELECT seq, body FROM events WHERE seq > ? ORDER BY seq LIMIT ?')
      .bind(since, PAGE)
      .all<{ seq: number; body: string }>()
  ).results;
  const out: unknown[] = [];
  for (const r of rows) {
    try {
      out.push(JSON.parse(r.body));
    } catch {
      /* пошкоджений рядок пропускаємо */
    }
  }
  return json(
    {
      events: out,
      head: rows.length ? rows[rows.length - 1]!.seq : since,
      more: rows.length === PAGE,
      rejected,
      mustChange: s.mustChange,
    },
    req,
    env,
  );
}

async function snapshot(req: Request, env: Env): Promise<Response> {
  const b = await body<{ rows?: unknown }>(req);
  if (!Array.isArray(b.rows) || b.rows.length > 20_000) throw new HttpError(400, 'bad-rows');
  const text = JSON.stringify(b.rows);
  if (text.length > 5_000_000) throw new HttpError(413, 'too-big');
  await env.DB.prepare(
    "INSERT INTO meta (k, v) VALUES ('tasks', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v",
  )
    .bind(text)
    .run();
  return json({ ok: true }, req, env);
}

async function accounts(req: Request, env: Env, s: Session, path: string): Promise<Response> {
  if (!s.admin) throw new HttpError(403, 'admin-only');
  if (req.method === 'GET') {
    const rows = (
      await env.DB.prepare(
        'SELECT login, admin, must_change, created, last_seen, password FROM users ORDER BY login',
      ).all<{
        login: string;
        password: string | null;
        admin: number;
        must_change: number;
        created: number;
        last_seen: number | null;
      }>()
    ).results;
    return json(
      rows.map((r) => ({
        login: r.login,
        admin: !!r.admin,
        mustChange: !!r.must_change,
        created: r.created,
        lastSeen: r.last_seen,
        password: r.password,
      })),
      req,
      env,
    );
  }
  if (req.method === 'POST') {
    const b = await body<{
      login?: unknown;
      key?: unknown;
      admin?: unknown;
      password?: unknown;
      temporary?: unknown;
    }>(req);
    const { login, key } = credentials(b);
    const admin = b.admin === true ? 1 : 0;
    // Пароль від Admin — постійний (людина може змінити сама), якщо не попросили тимчасовий
    const mustChange = b.temporary === true ? 1 : 0;
    const shown = visiblePassword(b);
    const exists = await env.DB.prepare('SELECT admin FROM users WHERE login = ?')
      .bind(login)
      .first<{ admin: number }>();
    const salt = randomHex(16);
    const hash = await sha256(salt + key);
    if (exists) {
      if (login === s.login) throw new HttpError(400, 'use-password-change');
      // Новий пароль: усі сесії людини закриваються
      await env.DB.batch([
        env.DB.prepare(
          'UPDATE users SET salt = ?, hash = ?, must_change = ?, admin = ?, password = ? WHERE login = ?',
        ).bind(salt, hash, mustChange, admin, shown, login),
        env.DB.prepare('DELETE FROM sessions WHERE login = ?').bind(login),
        env.DB.prepare('DELETE FROM attempts WHERE login = ?').bind(login),
      ]);
    } else {
      await env.DB.prepare(
        'INSERT INTO users (login, salt, hash, admin, must_change, created, password) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
        .bind(login, salt, hash, admin, mustChange, Date.now(), shown)
        .run();
    }
    return json({ ok: true, created: !exists }, req, env);
  }
  if (req.method === 'DELETE') {
    const login = decodeURIComponent(path.slice('/accounts/'.length));
    if (!LOGIN_RE.test(login)) throw new HttpError(400, 'bad-login');
    if (login === s.login) throw new HttpError(400, 'cannot-delete-self');
    await env.DB.batch([
      env.DB.prepare('DELETE FROM sessions WHERE login = ?').bind(login),
      env.DB.prepare('DELETE FROM users WHERE login = ?').bind(login),
    ]);
    return json({ ok: true }, req, env);
  }
  throw new HttpError(405, 'method');
}

/** Копія в Google Таблицю: нові події (за номером) і аркуш «Задачі». Викликається cron'ом щохвилини. */
export async function mirror(env: Env, fetchFn: typeof fetch = fetch): Promise<{ sent: number }> {
  if (!env.MIRROR_URL || !env.MIRROR_SECRET) return { sent: 0 };
  await ensureSchema(env.DB);
  const meta = async (k: string) =>
    (await env.DB.prepare('SELECT v FROM meta WHERE k = ?').bind(k).first<{ v: string }>())?.v ?? null;
  const setMeta = (k: string, v: string) =>
    env.DB.prepare('INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v')
      .bind(k, v)
      .run();
  const cursor = Number((await meta('mirror_seq')) ?? 0);
  const rows = (
    await env.DB.prepare('SELECT seq, ts, actor, type, body FROM events WHERE seq > ? ORDER BY seq LIMIT ?')
      .bind(cursor, MIRROR_BATCH)
      .all<{ seq: number; ts: number; actor: string; type: string; body: string }>()
  ).results;
  const tasks = await meta('tasks');
  const tasksSent = await meta('tasks_sent');
  const sendTasks = tasks !== null && tasks !== tasksSent;
  if (!rows.length && !sendTasks) return { sent: 0 };
  const res = await fetchFn(env.MIRROR_URL, {
    method: 'POST',
    // text/plain: Apps Script приймає без preflight
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      secret: env.MIRROR_SECRET,
      events: rows.map((r) => [r.seq, new Date(r.ts).toISOString(), r.actor, r.type, r.body]),
      tasks: sendTasks ? JSON.parse(tasks!) : null,
    }),
    redirect: 'follow',
  });
  const out = (await res.json().catch(() => null)) as { ok?: boolean; last?: number } | null;
  if (!out?.ok) throw new Error(`mirror failed: ${res.status}`);
  if (typeof out.last === 'number') await setMeta('mirror_seq', String(Math.max(cursor, out.last)));
  if (sendTasks) await setMeta('tasks_sent', tasks!);
  return { sent: rows.length };
}

async function route(req: Request, env: Env): Promise<Response> {
  const path = new URL(req.url).pathname.replace(/\/+$/, '') || '/';
  if (path === '/health') return json({ ok: true, ready: (await userCount(env)) > 0 }, req, env);
  if (req.method === 'POST' && path === '/setup') return setup(req, env);
  if (req.method === 'POST' && path === '/login') return login(req, env);
  const s = await auth(req, env);
  if (req.method === 'POST' && path === '/sync') return sync(req, env, s);
  if (req.method === 'POST' && path === '/logout') {
    const token = req.headers.get('Authorization')!.slice(7);
    await env.DB.prepare('DELETE FROM sessions WHERE hash = ?')
      .bind(await sha256(token))
      .run();
    return json({ ok: true }, req, env);
  }
  if (req.method === 'POST' && path === '/password') return changePassword(req, env, s);
  if (req.method === 'POST' && path === '/snapshot') return snapshot(req, env);
  if (path === '/accounts' || path.startsWith('/accounts/')) return accounts(req, env, s, path);
  throw new HttpError(404, 'not-found');
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(req, env) });
    try {
      await ensureSchema(env.DB);
      return await route(req, env);
    } catch (err) {
      if (err instanceof HttpError) return json({ ok: false, error: err.message }, req, env, err.status);
      console.error(err);
      return json({ ok: false, error: 'server' }, req, env, 500);
    }
  },
  async scheduled(_event: unknown, env: Env, ctx: Ctx): Promise<void> {
    ctx.waitUntil(mirror(env).catch((e) => console.error('[mirror]', e)));
  },
};
