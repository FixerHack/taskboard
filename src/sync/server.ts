// Синхронізація через власний сервер TaskBoard (Cloudflare Worker + D1): вхід за логіном і паролем.
// Пароль не йде на сервер: браузер перетворює його на ключ PBKDF2, сервер зберігає лише хеш ключа.
import type { AnyEvent } from '../domain/events';
import { SyncError, type SyncBackend } from './adapter';

export interface ServerConfig {
  /** Адреса Worker'а, напр. https://taskboard-api.<акаунт>.workers.dev */
  url: string;
  login: string;
  token: string;
  admin: boolean;
  mustChange: boolean;
}

export interface ServerMeta {
  since: number;
}

export interface Account {
  login: string;
  admin: boolean;
  mustChange: boolean;
  created: number;
  lastSeen: number | null;
  /** Пароль, який бачить Admin (null — людина ще не має видимого пароля). */
  password: string | null;
}

const PBKDF2_ITERATIONS = 600_000;
const SNAPSHOT_EVERY = 60_000;
const MAX_PAGES = 50;

/** Адреса сервера з налаштувань збірки (щоб учасники вводили лише логін і пароль). */
export function defaultServerUrl(): string {
  return ((import.meta.env.VITE_SYNC_URL as string | undefined) ?? '').trim();
}

export function normalizeServerUrl(input: string): string | null {
  try {
    const u = new URL(input.trim());
    const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
    if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) return null;
    if (u.username || u.password || u.search || u.hash) return null;
    return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
  } catch {
    return null;
  }
}

/** Ключ із пароля: PBKDF2-SHA256, сіль — адреса сервера й логін (однаковий ключ на будь-якому пристрої). */
export async function derivePasswordKey(
  password: string,
  url: string,
  login: string,
  iterations = PBKDF2_ITERATIONS,
): Promise<string> {
  const enc = new TextEncoder();
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(`taskboard:v1:${url}:${login}`), iterations },
    base,
    256,
  );
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export class ServerApi {
  constructor(
    readonly url: string,
    public token: string | null = null,
    private fetchFn: typeof fetch = (...a) => fetch(...a),
    /** Для тестів: менше ітерацій PBKDF2. */
    readonly iterations = PBKDF2_ITERATIONS,
  ) {}

  async req<T>(
    path: string,
    body?: unknown,
    method = body === undefined ? 'GET' : 'POST',
    signal?: AbortSignal,
  ): Promise<T> {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    const res = await this.fetchFn(`${this.url}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: 'no-store',
      signal,
    });
    let data: unknown = null;
    try {
      data = await res.json();
    } catch {
      /* без тіла */
    }
    if (res.ok) return data as T;
    const code = (data as { error?: string } | null)?.error ?? `HTTP ${res.status}`;
    if (res.status === 401 && path !== '/login') throw new SyncError(code, 401, null, true);
    if (res.status === 429 && path !== '/login') throw new SyncError(code, 429, Date.now() + 60_000);
    throw new SyncError(code, res.status);
  }

  key(login: string, password: string): Promise<string> {
    return derivePasswordKey(password, this.url, login, this.iterations);
  }

  health(): Promise<{ ok: boolean; ready: boolean }> {
    return this.req('/health');
  }

  async signIn(
    login: string,
    password: string,
    first = false,
  ): Promise<{ token: string; login: string; admin: boolean; mustChange: boolean }> {
    const r = await this.req<{ token: string; login: string; admin: boolean; mustChange: boolean }>(
      first ? '/setup' : '/login',
      // Сам пароль надсилаємо лише при створенні акаунта Admin (щоб показати його в «Учасники»)
      first
        ? { login, key: await this.key(login, password), password }
        : { login, key: await this.key(login, password) },
    );
    this.token = r.token;
    return r;
  }

  async changePassword(login: string, password: string): Promise<string> {
    const r = await this.req<{ token: string }>('/password', {
      key: await this.key(login, password),
      password,
    });
    this.token = r.token;
    return r.token;
  }

  accounts(): Promise<Account[]> {
    return this.req('/accounts');
  }

  async setAccount(login: string, password: string, admin = false): Promise<{ created: boolean }> {
    return this.req('/accounts', { login, key: await this.key(login, password), admin, password });
  }

  deleteAccount(login: string): Promise<unknown> {
    return this.req(`/accounts/${encodeURIComponent(login)}`, undefined, 'DELETE');
  }

  logout(): Promise<unknown> {
    return this.req('/logout', {});
  }
}

interface SyncReply {
  events: unknown[];
  head: number;
  more: boolean;
  rejected: number;
  mustChange: boolean;
}

export class ServerAdapter implements SyncBackend {
  readonly kind = 'server' as const;
  /** Основний канал — довге опитування (watch); інтервал — лише запасний. */
  readonly pollMs = 30_000;
  readonly idlePollMs = 30_000;
  readonly pushDelayMs = 300;
  meta: ServerMeta = { since: 0 };
  snapshot: (() => (string | number)[][]) | null = null;
  readonly api: ServerApi;
  private stash: unknown[] = [];
  private lastSnapshot = 0;
  private lastSnapshotText = '';

  constructor(
    readonly cfg: ServerConfig,
    fetchFn?: typeof fetch,
  ) {
    this.api = new ServerApi(cfg.url, cfg.token, fetchFn);
  }

  /** Один запит: відправити свої події й одразу отримати нові. Далі — сторінками, якщо їх багато. */
  private async exchange(events: AnyEvent[]): Promise<void> {
    let batch: AnyEvent[] = events;
    for (let page = 0; page < MAX_PAGES; page++) {
      const r = await this.api.req<SyncReply>('/sync', { events: batch, since: this.meta.since });
      this.stash.push(...r.events);
      this.meta.since = Math.max(this.meta.since, r.head);
      this.cfg.mustChange = r.mustChange;
      batch = [];
      if (!r.more) break;
    }
  }

  /**
   * Довге опитування: сервер тримає запит до 20 с і відповідає, щойно хтось щось змінив.
   * Іде паралельно з відправкою; повтори подій відкидаються за id при прийомі.
   */
  async watch(signal: AbortSignal): Promise<unknown[]> {
    const r = await this.api.req<SyncReply>(
      '/sync',
      { events: [], since: this.meta.since, wait: 20 },
      'POST',
      signal,
    );
    this.meta.since = Math.max(this.meta.since, r.head);
    this.cfg.mustChange = r.mustChange;
    return r.events;
  }

  async push(events: AnyEvent[]): Promise<void> {
    const own = events.filter((e) => e.actor === this.cfg.login);
    // Пакетами по 500 (ліміт сервера)
    for (let i = 0; i < own.length; i += 500) await this.exchange(own.slice(i, i + 500));
    await this.sendSnapshot();
  }

  async pull(): Promise<unknown[]> {
    if (this.stash.length === 0) await this.exchange([]);
    const out = this.stash;
    this.stash = [];
    return out;
  }

  /** Рядки аркуша «Задачі» для копії в Google Таблицю — не частіше раз на хвилину й лише якщо змінились. */
  async sendSnapshot(): Promise<void> {
    if (!this.snapshot || Date.now() - this.lastSnapshot < SNAPSHOT_EVERY) return;
    const rows = this.snapshot();
    const text = JSON.stringify(rows);
    if (text === this.lastSnapshotText) return;
    this.lastSnapshot = Date.now();
    try {
      await this.api.req('/snapshot', { rows });
      this.lastSnapshotText = text;
    } catch (err) {
      if (err instanceof SyncError && err.needsAuth) throw err;
      console.warn('[sync] snapshot failed', err);
    }
  }
}
