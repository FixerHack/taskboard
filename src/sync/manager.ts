// Керує синхронізацією: debounce відправки, polling активної вкладки, офлайн-черга, backoff.
import type { AppStore } from '../app/store';
import type { Storage } from '../storage/db';
import { SyncError, type SyncBackend } from './adapter';
import { GitHubRepoAdapter, type GitHubConfig } from './github';
import { GoogleSheetsAdapter, type SheetTab, type SheetsConfig } from './sheets';
import { signInWithGoogle } from './googleAuth';

export interface StoredGitHubConfig extends GitHubConfig {
  kind?: 'github';
  login: string;
}
export interface StoredSheetsConfig extends SheetsConfig {
  kind: 'sheets';
}
export type StoredSyncConfig = StoredGitHubConfig | StoredSheetsConfig;

/** Рядки для аркуша «Задачі»; підставляє застосунок (щоб sync не залежав від UI). */
export const snapshotHook: { rows: (() => (string | number)[][]) | null } = { rows: null };

const PUSH_DEBOUNCE = 4000;
const POLL_INTERVAL = 25_000;

export class SyncManager {
  adapter: SyncBackend | null = null;
  config: StoredSyncConfig | null = null;
  private pushTimer: ReturnType<typeof setTimeout> | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private busy: Promise<void> = Promise.resolve();
  private backoffUntil = 0;
  private rateLimitUntil = 0;
  private failures = 0;
  private listening = false;

  constructor(
    private store: AppStore,
    private storage: Storage | null,
    private fetchFn?: typeof fetch,
  ) {
    store.onLocalEvents = () => this.schedulePush();
  }

  async load(): Promise<void> {
    const cfg = await this.storage?.get<StoredSyncConfig>('sync');
    if (cfg) await this.start(cfg, false);
  }

  /** Підключення: перевірка токена/прав, збереження налаштувань, перший pull. */
  async connect(cfg: GitHubConfig): Promise<{ login: string; canPush: boolean }> {
    const adapter = new GitHubRepoAdapter(cfg, this.fetchFn);
    const v = await adapter.verify();
    const stored: StoredGitHubConfig = { kind: 'github', ...cfg, login: v.login };
    await this.storage?.set('sync', stored);
    await this.storage?.del('syncMeta');
    await this.start(stored, true);
    return v;
  }

  /**
   * Підключення до Google Таблиці (вхід уже виконано). Якщо userId відомий — одразу займаємо
   * свій аркуш журналу; інакше лише читаємо, а людина обере себе зі списку команди (claimSheets).
   */
  async connectSheets(cfg: SheetsConfig): Promise<{ title: string }> {
    const adapter = new GoogleSheetsAdapter(cfg, this.fetchFn);
    const v = await adapter.verify();
    if (cfg.userId) await adapter.claim(cfg.userId);
    const stored: StoredSheetsConfig = { kind: 'sheets', ...cfg };
    await this.storage?.set('sync', stored);
    await this.storage?.del('syncMeta');
    await this.start(stored, true);
    return v;
  }

  /** Аркуші журналу таблиці: хто вже зайняв який логін. */
  async sheetTabs(): Promise<SheetTab[]> {
    if (!(this.adapter instanceof GoogleSheetsAdapter)) return [];
    return this.adapter.tabs();
  }

  /** Обрати себе в команді (режим Таблиць): створює захищений аркуш журналу. */
  async claimSheets(userId: string): Promise<void> {
    const a = this.adapter;
    if (!(a instanceof GoogleSheetsAdapter) || this.config?.kind !== 'sheets') return;
    await a.claim(userId);
    a.cfg.userId = userId;
    this.config = { ...this.config, userId };
    await this.storage?.set('sync', this.config);
    await this.store.setMe(userId);
    this.schedulePush(0);
  }

  /** Повторний вхід у Google (токен діє ~1 год). Викликати синхронно з обробника кліку. */
  reauth(): Promise<void> {
    const cfg = this.config;
    if (cfg?.kind !== 'sheets') return Promise.resolve();
    return signInWithGoogle(cfg.clientId, cfg.email).then(async (tok) => {
      const next: StoredSheetsConfig = { ...cfg, accessToken: tok.accessToken, expiresAt: tok.expiresAt };
      this.config = next;
      if (this.adapter instanceof GoogleSheetsAdapter) {
        this.adapter.cfg.accessToken = tok.accessToken;
        this.adapter.cfg.expiresAt = tok.expiresAt;
      }
      await this.storage?.set('sync', next);
      this.backoffUntil = this.rateLimitUntil = 0;
      this.failures = 0;
      this.store.setSync({ status: 'idle', message: '' });
      await this.syncNow();
    });
  }

  async disconnect(wipeToken = true): Promise<void> {
    this.stop();
    this.adapter = null;
    this.config = null;
    if (wipeToken) {
      await this.storage?.del('sync');
      await this.storage?.del('syncMeta');
    }
    this.store.setSync({ status: 'local', message: '' });
  }

  private async start(cfg: StoredSyncConfig, initial: boolean): Promise<void> {
    this.config = cfg;
    let identity: string | null;
    if (cfg.kind === 'sheets') {
      const a = new GoogleSheetsAdapter(cfg, this.fetchFn);
      a.snapshot = snapshotHook.rows;
      this.adapter = a;
      identity = cfg.userId;
    } else {
      this.adapter = new GitHubRepoAdapter(cfg, this.fetchFn);
      identity = cfg.login; // Ідентичність = GitHub login
    }
    const meta = await this.storage?.get<unknown>('syncMeta');
    if (meta && typeof meta === 'object' && this.metaFits(meta)) this.adapter.meta = meta;
    if (identity && this.store.state.me !== identity) await this.store.setMe(identity);
    this.store.setSync({ status: 'idle', message: '' });
    this.listen();
    this.startPolling();
    await this.syncNow();
    if (initial) this.schedulePush(0);
  }

  /** Збережений стан читання має відповідати типу бекенда (після зміни GitHub ↔ Таблиці). */
  private metaFits(meta: object): boolean {
    return this.adapter?.kind === 'sheets' ? 'rows' in meta : 'shas' in meta;
  }

  stop(): void {
    if (this.pollTimer) clearInterval(this.pollTimer);
    if (this.pushTimer) clearTimeout(this.pushTimer);
    this.pollTimer = null;
    this.pushTimer = null;
  }

  private listen(): void {
    if (this.listening || typeof window === 'undefined') return;
    this.listening = true;
    document.addEventListener('visibilitychange', () => {
      if (!this.adapter) return;
      if (document.visibilityState === 'visible') {
        this.startPolling();
        void this.syncNow();
      } else if (this.pollTimer) {
        // Пауза у фоні — економимо rate limit
        clearInterval(this.pollTimer);
        this.pollTimer = null;
        void this.pushNow();
      }
    });
    window.addEventListener('online', () => {
      if (!this.adapter) return;
      // Мережевий backoff більше не актуальний; ліміт API (rateLimitUntil) — лишається.
      this.backoffUntil = this.rateLimitUntil;
      this.failures = 0;
      void this.syncNow();
    });
    window.addEventListener(
      'offline',
      () => this.adapter && this.store.setSync({ status: 'offline', message: '' }),
    );
  }

  private startPolling(): void {
    if (this.pollTimer || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) return;
    this.pollTimer = setInterval(() => void this.syncNow(), POLL_INTERVAL);
  }

  schedulePush(delay = PUSH_DEBOUNCE): void {
    if (!this.adapter) return;
    if (this.pushTimer) clearTimeout(this.pushTimer);
    this.pushTimer = setTimeout(() => {
      this.pushTimer = null;
      void this.pushNow();
    }, delay);
  }

  /** Послідовне виконання операцій синхронізації. */
  private exclusive(fn: () => Promise<void>): Promise<void> {
    const next = this.busy.then(fn, fn);
    this.busy = next.catch(() => undefined);
    return next;
  }

  async syncNow(): Promise<void> {
    await this.pushNow();
    await this.pullNow();
  }

  pullNow(): Promise<void> {
    return this.exclusive(async () => {
      const a = this.adapter;
      if (!a || Date.now() < this.backoffUntil) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        this.store.setSync({ status: 'offline' });
        return;
      }
      this.store.setSync({ status: 'syncing' });
      try {
        const raw = await a.pull();
        if (raw.length) {
          const res = await this.store.receive(raw, false);
          if (res.errors.length) console.warn('[sync] invalid events skipped:', res.errors.slice(0, 5));
          // Спершу події мають бути в IndexedDB, лише потім — позначка «файл прочитано».
          await this.store.flush();
        }
        await this.storage?.set('syncMeta', a.meta);
        this.ok();
      } catch (err) {
        this.fail(err);
      }
    });
  }

  pushNow(): Promise<void> {
    return this.exclusive(async () => {
      const a = this.adapter;
      if (!a || !this.storage || Date.now() < this.backoffUntil) return;
      await this.store.flush();
      const outbox = await this.storage.outbox();
      if (outbox.length === 0) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        this.store.setSync({ status: 'offline', pending: outbox.length });
        return;
      }
      this.store.setSync({ status: 'syncing', pending: outbox.length });
      try {
        // GitHub: кожна подія йде у файл свого автора. Таблиці: лише власні події у свій аркуш —
        // чужі (створені тут через «Перемкнути користувача») лишаються локальними.
        if (a.kind === 'sheets') {
          const me = this.config?.kind === 'sheets' ? this.config.userId : null;
          if (!me) return; // ще не обрано себе в команді
          const foreign = outbox.filter((e) => e.actor !== me).length;
          if (foreign) console.warn(`[sync] ${foreign} events by other members stay local`);
        }
        await a.push(outbox);
        await this.storage.clearOutbox(outbox.map((e) => e.id));
        await this.storage.set('syncMeta', a.meta);
        this.store.setSync({ pending: await this.storage.outboxSize() });
        this.ok();
      } catch (err) {
        this.fail(err);
      }
    });
  }

  private ok(): void {
    this.failures = 0;
    this.backoffUntil = 0;
    this.rateLimitUntil = 0;
    this.store.setSync({ status: 'idle', message: '', lastSyncAt: Date.now() });
  }

  private fail(err: unknown): void {
    this.failures++;
    if (err instanceof SyncError && err.needsAuth && this.adapter?.kind === 'sheets') {
      // Без входу автоповтор марний — чекаємо, поки людина натисне «Увійти»
      this.backoffUntil = Number.MAX_SAFE_INTEGER;
      this.store.setSync({ status: 'auth', message: '' });
      return;
    }
    if (err instanceof SyncError && err.rateLimited) {
      this.backoffUntil = this.rateLimitUntil = err.resetAt!;
      this.store.setSync({
        status: 'error',
        message: `rate limit → ${new Date(err.resetAt!).toLocaleTimeString()}`,
      });
      return;
    }
    if (err instanceof SyncError && (err.status === 401 || err.status === 403 || err.status === 404)) {
      this.store.setSync({ status: 'error', message: err.message });
      this.backoffUntil = Date.now() + 5 * 60_000;
      return;
    }
    const offline = err instanceof TypeError; // мережева помилка fetch
    // Експоненційний backoff: 5с, 10с, 20с… до 5 хв
    this.backoffUntil = Date.now() + Math.min(5 * 60_000, 5000 * 2 ** (this.failures - 1));
    this.store.setSync({
      status: offline ? 'offline' : 'error',
      message: offline ? '' : String((err as Error)?.message ?? err),
    });
    if (this.pushTimer === null) this.schedulePush(this.backoffUntil - Date.now() + 100);
  }
}
