/* eslint-disable @typescript-eslint/no-explicit-any -- відповіді сервера в тестах */
// Сервер на Worker'і проти справжнього SQLite (node:sqlite) — та сама SQL, що в D1.
import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import worker, {
  mirror,
  resetSchemaFlag,
  setSleep,
  type D1Database,
  type D1Statement,
  type Env,
} from '../server/worker';
import { baseTeam, ev } from './helpers';
import { ServerApi, normalizeServerUrl } from '../src/sync/server';

function fakeD1(): D1Database {
  const db = new DatabaseSync(':memory:');
  const stmt = (sql: string, values: unknown[] = []): D1Statement =>
    ({
      bind: (...v: unknown[]) => stmt(sql, v),
      first: async <T>() => (db.prepare(sql).get(...(values as never[])) as T | undefined) ?? null,
      all: async <T>() => ({ results: db.prepare(sql).all(...(values as never[])) as T[] }),
      run: async () => db.prepare(sql).run(...(values as never[])),
      // для batch
      _run: () => db.prepare(sql).run(...(values as never[])),
    }) as D1Statement;
  return {
    prepare: (sql) => stmt(sql),
    batch: async (list) => {
      db.exec('BEGIN');
      try {
        const out = list.map((s) => (s as unknown as { _run: () => unknown })._run());
        db.exec('COMMIT');
        return out;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
    exec: async (sql) => db.exec(sql),
  };
}

const ORIGIN = 'https://fixerhack.github.io';
let env: Env;
const key = (c: string) => c.repeat(64).slice(0, 64);

async function call(
  path: string,
  body?: unknown,
  token?: string,
  method = body === undefined ? 'GET' : 'POST',
) {
  const res = await worker.fetch(
    new Request(`https://api.test${path}`, {
      method,
      headers: {
        Origin: ORIGIN,
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    env,
  );
  return { status: res.status, body: (await res.json()) as Record<string, any>, headers: res.headers };
}

beforeEach(() => {
  resetSchemaFlag();
  setSleep(async () => {});
  env = { DB: fakeD1(), ALLOWED_ORIGINS: `${ORIGIN},http://localhost:4190` };
});

describe('TaskBoard server (Worker + D1)', () => {
  it('first account is the admin; setup works only once', async () => {
    expect((await call('/health')).body.ready).toBe(false);
    const a = await call('/setup', { login: 'lead', key: key('a') });
    expect(a.status).toBe(200);
    expect(a.body).toMatchObject({ login: 'lead', admin: true, mustChange: false });
    expect(a.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
    expect((await call('/setup', { login: 'eve', key: key('b') })).status).toBe(409);
    expect((await call('/health')).body.ready).toBe(true);
  });

  it('login: wrong password, lock after 5 failures, bad input', async () => {
    await call('/setup', { login: 'lead', key: key('a') });
    expect((await call('/login', { login: 'lead', key: key('b') })).status).toBe(401);
    expect((await call('/login', { login: 'nobody', key: key('b') })).status).toBe(401);
    expect((await call('/login', { login: 'Lead!', key: key('a') })).status).toBe(400);
    expect((await call('/login', { login: 'lead', key: 'short' })).status).toBe(400);
    for (let i = 0; i < 4; i++) await call('/login', { login: 'lead', key: key('b') });
    // Після 5 помилок навіть правильний пароль чекає 10 хв
    expect((await call('/login', { login: 'lead', key: key('a') })).status).toBe(429);
  });

  it('accounts: admin creates a member with a permanent password the Admin can see', async () => {
    const admin = (await call('/setup', { login: 'lead', key: key('a'), password: 'lead-pass' })).body
      .token as string;
    expect(
      (await call('/accounts', { login: 'ann', key: key('1'), password: 'ann-pass' }, admin)).body.created,
    ).toBe(true);
    const ann = await call('/login', { login: 'ann', key: key('1') });
    expect(ann.body).toMatchObject({ login: 'ann', admin: false, mustChange: false });
    // Лише Admin бачить паролі
    const shown = (await call('/accounts', undefined, admin)).body as unknown as {
      login: string;
      password: string;
    }[];
    expect(shown.map((x) => [x.login, x.password])).toEqual([
      ['ann', 'ann-pass'],
      ['lead', 'lead-pass'],
    ]);
    // Тимчасовий пароль — лише на прохання
    await call('/accounts', { login: 'bob', key: key('b'), temporary: true }, admin);
    expect((await call('/login', { login: 'bob', key: key('b') })).body.mustChange).toBe(true);
    await call('/accounts/bob', undefined, admin, 'DELETE');
    expect((await call('/accounts', undefined, ann.body.token)).status).toBe(403);
    const changed = await call('/password', { key: key('2'), password: 'ann-own' }, ann.body.token);
    expect(changed.body.mustChange).toBe(false);
    // Стара сесія закрита, нова працює; старий пароль більше не підходить
    expect((await call('/sync', { events: [], since: 0 }, ann.body.token)).status).toBe(401);
    expect((await call('/sync', { events: [], since: 0 }, changed.body.token)).status).toBe(200);
    expect((await call('/login', { login: 'ann', key: key('1') })).status).toBe(401);
    // Скидання пароля адміном закриває всі сесії людини
    await call('/accounts', { login: 'ann', key: key('3') }, admin);
    expect((await call('/sync', { events: [], since: 0 }, changed.body.token)).status).toBe(401);
    const list = (await call('/accounts', undefined, admin)).body as unknown as {
      login: string;
      password: string | null;
    }[];
    expect(list.map((x) => x.login)).toEqual(['ann', 'lead']);
    expect(list[0]!.password).toBeNull();
    expect((await call('/accounts/ann', undefined, admin, 'DELETE')).status).toBe(200);
    expect((await call('/login', { login: 'ann', key: key('3') })).status).toBe(401);
    expect((await call('/accounts/lead', undefined, admin, 'DELETE')).status).toBe(400);
  });

  it('sync: only own events, idempotent, paged by sequence number', async () => {
    const lead = (await call('/setup', { login: 'lead', key: key('a') })).body.token as string;
    await call('/accounts', { login: 'ann', key: key('1') }, lead);
    const ann = (await call('/login', { login: 'ann', key: key('1') })).body.token as string;

    const events = baseTeam();
    const forged = ev('task.comment', 'ann', 't1', { commentId: 'c', text: 'not mine' });
    const r1 = await call('/sync', { events: [...events, forged], since: 0 }, lead);
    expect(r1.body.rejected).toBe(1);
    expect(r1.body.events).toHaveLength(events.length);
    const head = r1.body.head as number;
    // Повтор після збою мережі — без дублікатів
    expect((await call('/sync', { events, since: head }, lead)).body.events).toHaveLength(0);

    const got = await call('/sync', { events: [], since: 0 }, ann);
    expect((got.body.events as { id: string }[]).map((e) => e.id)).toEqual(events.map((e) => e.id));
    const move = ev('task.comment', 'ann', 't1', { commentId: 'c2', text: 'hi' });
    await call('/sync', { events: [move], since: got.body.head }, ann);
    const back = await call('/sync', { events: [], since: head }, lead);
    expect((back.body.events as { id: string }[]).map((e) => e.id)).toEqual([move.id]);
    expect((await call('/sync', { events: [] }, undefined)).status).toBe(401);
  });

  it('long poll waits for changes and answers as soon as someone writes', async () => {
    const lead = (await call('/setup', { login: 'lead', key: key('a') })).body.token as string;
    await call('/accounts', { login: 'ann', key: key('1') }, lead);
    const ann = (await call('/login', { login: 'ann', key: key('1') })).body.token as string;
    const head = (await call('/sync', { events: baseTeam(), since: 0 }, lead)).body.head as number;
    // Без змін: сервер перевіряє раз на секунду до 20 разів і віддає порожньо
    let ticks = 0;
    setSleep(async () => void ticks++);
    expect((await call('/sync', { events: [], since: head, wait: 20 }, ann)).body.events).toEqual([]);
    expect(ticks).toBe(20);
    // Хтось пише на 3-й секунді — відповідь одразу після цього
    ticks = 0;
    const late = ev('task.comment', 'lead', 't1', { commentId: 'c9', text: 'щойно' });
    setSleep(async () => {
      if (++ticks === 3) await call('/sync', { events: [late], since: head }, lead);
    });
    const got = await call('/sync', { events: [], since: head, wait: 20 }, ann);
    expect((got.body.events as { id: string }[]).map((e) => e.id)).toEqual([late.id]);
    expect(ticks).toBe(3);
  });

  it('mirror sends new events and the Tasks sheet to Apps Script once', async () => {
    const lead = (await call('/setup', { login: 'lead', key: key('a') })).body.token as string;
    await call('/sync', { events: baseTeam(), since: 0 }, lead);
    await call(
      '/snapshot',
      {
        rows: [
          ['ID', 'Назва'],
          ['t1', '=HACK()'],
        ],
      },
      lead,
    );
    env.MIRROR_URL = 'https://script.test/exec';
    env.MIRROR_SECRET = 's3cret';
    const sent: { secret: string; events: unknown[][]; tasks: unknown }[] = [];
    let last = 0;
    const fetchFn = (async (_url: string, init: RequestInit) => {
      const b = JSON.parse(String(init.body));
      sent.push(b);
      if (b.events.length) last = b.events[b.events.length - 1][0];
      return new Response(JSON.stringify({ ok: true, last }));
    }) as unknown as typeof fetch;
    expect((await mirror(env, fetchFn)).sent).toBe(baseTeam().length);
    expect(sent[0]!.secret).toBe('s3cret');
    expect(sent[0]!.tasks).toEqual([
      ['ID', 'Назва'],
      ['t1', '=HACK()'],
    ]);
    // Нічого нового — запиту немає
    expect((await mirror(env, fetchFn)).sent).toBe(0);
    expect(sent).toHaveLength(1);
  });

  it('CORS preflight and unknown origins', async () => {
    const pre = await worker.fetch(
      new Request('https://api.test/sync', {
        method: 'OPTIONS',
        headers: { Origin: 'http://localhost:4190' },
      }),
      env,
    );
    expect(pre.status).toBe(204);
    expect(pre.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:4190');
    const evil = await worker.fetch(
      new Request('https://api.test/health', { headers: { Origin: 'https://evil.test' } }),
      env,
    );
    expect(evil.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
  });
});

describe('client ↔ server', () => {
  const viaWorker = (async (input: RequestInfo | URL, init?: RequestInit) =>
    worker.fetch(
      new Request(String(input), { ...init, headers: { ...(init?.headers as object), Origin: ORIGIN } }),
      env,
    )) as typeof fetch;

  it('admin sets up, gives a member a temporary password, both exchange events', async () => {
    const { AppStore } = await import('../src/app/store');
    const { Storage } = await import('../src/storage/db');
    const { SyncManager } = await import('../src/sync/manager');
    const URL_ = 'https://api.test';

    // Admin: локальна команда → перший акаунт на сервері → усе журналу йде на сервер
    const db1 = await Storage.open('srv1-' + Math.random());
    const s1 = new AppStore(db1);
    await s1.init();
    await s1.receive(baseTeam(), true);
    await s1.setMe('lead');
    const adminApi = new ServerApi(URL_, null, viaWorker, 1000);
    expect((await adminApi.health()).ready).toBe(false);
    const a = await adminApi.signIn('lead', 'admin-pass-1', true);
    const m1 = new SyncManager(s1, db1, viaWorker);
    await m1.connectServer({ url: URL_, login: 'lead', token: a.token, admin: true, mustChange: false });
    await m1.syncNow();
    m1.stop();
    expect(await db1.outboxSize()).toBe(0);
    adminApi.token = m1.serverApi()!.token;
    await adminApi.setAccount('ann', 'temp-pass-1');

    // Учасник: вхід із тимчасовим паролем → має змінити пароль → бачить команду
    const db2 = await Storage.open('srv2-' + Math.random());
    const s2 = new AppStore(db2);
    await s2.init();
    const annApi = new ServerApi(URL_, null, viaWorker, 1000);
    await expect(annApi.signIn('ann', 'wrong-pass')).rejects.toThrow('wrong-password');
    const r = await annApi.signIn('ann', 'temp-pass-1');
    expect(r.mustChange).toBe(false);
    expect((await adminApi.accounts()).find((x) => x.login === 'ann')?.password).toBe('temp-pass-1');
    const m2 = new SyncManager(s2, db2, viaWorker);
    // Обовʼязкова зміна пароля (якщо Admin видав тимчасовий) усе ще працює
    await m2.connectServer({ url: URL_, login: 'ann', token: r.token, admin: false, mustChange: true });
    m2.stop();
    expect(s2.state.sync.mustChangePassword).toBe(true);
    expect(s2.state.me).toBe('ann');
    expect(s2.state.data.team?.members.ann).toBeTruthy();
    // Новий пароль через ту саму сесію; потім зміна від Ann доходить до Admin
    const token = await new ServerApi(URL_, r.token, viaWorker, 1000).changePassword('ann', 'my-own-pass');
    await m2.updateServerSession(token, false);
    m2.stop();
    expect(s2.state.sync.mustChangePassword).toBe(false);
    expect(
      s2.dispatch({
        type: 'team.member.update',
        entity: 'team1',
        payload: { userId: 'ann', capacityHoursPerWeek: 20 },
      }),
    ).toHaveLength(1);
    await m2.syncNow();
    m2.stop();
    await m1.syncNow();
    m1.stop();
    expect(s1.state.data.team?.members.ann?.capacityHoursPerWeek).toBe(20);

    // Admin забирає доступ → у Ann сесія закінчується, синхронізація просить увійти
    await adminApi.deleteAccount('ann');
    await m2.pullNow();
    expect(s2.state.sync.status).toBe('auth');
  });

  it('normalizes server addresses', () => {
    expect(normalizeServerUrl('https://taskboard-api.x.workers.dev/')).toBe(
      'https://taskboard-api.x.workers.dev',
    );
    expect(normalizeServerUrl('http://localhost:8787')).toBe('http://localhost:8787');
    expect(normalizeServerUrl('http://evil.test')).toBeNull();
    expect(normalizeServerUrl('https://u:p@x.dev')).toBeNull();
    expect(normalizeServerUrl('nope')).toBeNull();
  });
});
