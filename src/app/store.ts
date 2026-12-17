// Стор застосунку: optimistic UI поверх журналу подій.
// Локальна подія → одразу в стан → асинхронно в IndexedDB + outbox → синхронізація.
import { applyEvent, replay } from '../domain/reducer';
import { emptyState } from '../domain/defaults';
import { compareEvents, eventKey, type AnyEvent } from '../domain/events';
import { ulid } from '../domain/ulid';
import { invert, type AnyDraft } from '../domain/undo';
import { validateEvent } from '../domain/validate';
import type { State } from '../domain/types';
import type { Storage } from '../storage/db';

export type SyncStatus = 'local' | 'idle' | 'syncing' | 'offline' | 'error' | 'auth';

export interface AppState {
  ready: boolean;
  me: string | null;
  data: State;
  sync: {
    status: SyncStatus;
    message: string;
    pending: number;
    lastSyncAt: number | null;
    /** Сервер: людина ввійшла з тимчасовим паролем і має задати свій. */
    mustChangePassword?: boolean;
  };
  canUndo: boolean;
  canRedo: boolean;
  toast: { id: number; text: string; kind: 'info' | 'error' } | null;
  /** Крок онбордингу (null — завершено). */
  onboarding: number | null;
}

type Listener = () => void;

const SNAPSHOT_EVERY = 300;

/**
 * Write-ahead буфер у localStorage: локальні події записуються туди синхронно,
 * тож перезавантаження/закриття вкладки до коміту IndexedDB нічого не втрачає.
 * Під час init недописане доливається в IndexedDB, після коміту — прибирається.
 */
const WAL_KEY = 'taskboard:wal';
const ME_KEY = 'taskboard:me';
const wal = {
  read(): unknown[] {
    try {
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(WAL_KEY) : null;
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  },
  write(list: unknown[]): void {
    try {
      if (list.length) localStorage.setItem(WAL_KEY, JSON.stringify(list));
      else localStorage.removeItem(WAL_KEY);
    } catch {
      /* квота/приватний режим — лишається лише IndexedDB */
    }
  },
  append(events: AnyEvent[]): void {
    if (typeof localStorage === 'undefined') return;
    this.write([...this.read(), ...events]);
  },
  remove(ids: Set<string>): void {
    if (typeof localStorage === 'undefined') return;
    this.write(this.read().filter((e) => !ids.has((e as { id?: string }).id ?? '')));
  },
};

export class AppStore {
  state: AppState = {
    ready: false,
    me: null,
    data: emptyState(),
    sync: { status: 'local', message: '', pending: 0, lastSyncAt: null },
    canUndo: false,
    canRedo: false,
    toast: null,
    onboarding: null,
  };
  private events: AnyEvent[] = [];
  private eventIds = new Set<string>();
  private listeners = new Set<Listener>();
  private undoStack: AnyDraft[][] = [];
  private redoStack: AnyDraft[][] = [];
  private sinceSnapshot = 0;
  private persistQueue: Promise<unknown> = Promise.resolve();
  /** Викликається після локальних подій — синхронізація підписується сюди. */
  onLocalEvents: ((events: AnyEvent[]) => void) | null = null;
  /** Лічильник змін журналу (для кешу аналітики). */
  revision = 0;

  constructor(private storage: Storage | null) {}

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private set(patch: Partial<AppState>): void {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }

  allEvents(): readonly AnyEvent[] {
    return this.events;
  }

  async init(): Promise<void> {
    if (!this.storage) {
      this.set({ ready: true });
      return;
    }
    // Долити події, що не встигли потрапити в IndexedDB перед закриттям вкладки.
    const pendingWal = wal.read().flatMap((r) => {
      const v = validateEvent(r);
      return v.ok ? [v.event] : [];
    });
    if (pendingWal.length) await this.storage.addEvents(pendingWal, true);
    wal.write([]);
    const [loaded, me, pending] = await Promise.all([
      this.storage.loadState(),
      this.storage.get<string>('me'),
      this.storage.outboxSize(),
    ]);
    this.events = loaded.events.sort(compareEvents);
    this.eventIds = new Set(this.events.map((e) => e.id));
    if (!loaded.fromSnapshot && this.events.length > 0)
      void this.storage.saveSnapshot(structuredClone(loaded.state));
    this.revision++;
    const ob = typeof localStorage !== 'undefined' ? localStorage.getItem('onboarding') : null;
    this.set({
      ready: true,
      data: loaded.state,
      me: me ?? (typeof localStorage !== 'undefined' ? localStorage.getItem(ME_KEY) : null),
      sync: { ...this.state.sync, pending },
      onboarding: ob ? Number(ob) : null,
    });
  }

  async setMe(userId: string | null): Promise<void> {
    this.undoStack = [];
    this.redoStack = [];
    this.set({ me: userId, canUndo: false, canRedo: false });
    // Синхронна копія: перезавантаження до коміту IndexedDB не «забуде» користувача.
    try {
      if (userId) localStorage.setItem(ME_KEY, userId);
      else localStorage.removeItem(ME_KEY);
    } catch {
      /* ignore */
    }
    if (userId) await this.storage?.set('me', userId);
    else await this.storage?.del('me');
  }

  setOnboarding(step: number | null): void {
    if (step === null) localStorage.removeItem('onboarding');
    else localStorage.setItem('onboarding', String(step));
    this.set({ onboarding: step });
  }

  toast(text: string, kind: 'info' | 'error' = 'info'): void {
    const id = Date.now();
    this.set({ toast: { id, text, kind } });
    setTimeout(() => {
      if (this.state.toast?.id === id) this.set({ toast: null });
    }, 3500);
  }

  setSync(patch: Partial<AppState['sync']>): void {
    this.set({ sync: { ...this.state.sync, ...patch } });
  }

  /**
   * Створює та застосовує локальні події від імені поточного користувача.
   * Повертає застосовані події (відхилені правами — не потрапляють у журнал).
   */
  dispatch(drafts: AnyDraft | AnyDraft[], opts: { actor?: string } = {}): AnyEvent[] {
    const { applied, inverses } = this.applyDrafts(Array.isArray(drafts) ? drafts : [drafts], opts.actor);
    if (inverses.length) {
      this.undoStack.push(inverses);
      if (this.undoStack.length > 100) this.undoStack.shift();
      this.redoStack = [];
    }
    this.publish(applied);
    return applied;
  }

  undo(): void {
    const inv = this.undoStack.pop();
    if (!inv) return;
    const { applied, inverses } = this.applyDrafts(inv);
    if (inverses.length) this.redoStack.push(inverses);
    this.publish(applied, true);
  }

  redo(): void {
    const drafts = this.redoStack.pop();
    if (!drafts) return;
    const { applied, inverses } = this.applyDrafts(drafts);
    if (inverses.length) this.undoStack.push(inverses);
    this.publish(applied, true);
  }

  private applyDrafts(
    list: AnyDraft[],
    actorOverride?: string,
  ): { applied: AnyEvent[]; inverses: AnyDraft[] } {
    const actor = actorOverride ?? this.state.me;
    const applied: AnyEvent[] = [];
    const inverses: AnyDraft[] = [];
    if (!actor) return { applied, inverses };
    const data = this.state.data;
    let ts = Math.max(Date.now(), this.lastTs() + 1);
    for (const d of list) {
      const raw = {
        id: ulid(ts),
        ts,
        actor,
        type: d.type,
        entity: d.entity,
        payload: d.payload,
        v: 1 as const,
      };
      ts++;
      const valid = validateEvent(raw);
      if (!valid.ok) {
        this.toast(`Некоректні дані: ${valid.error}`, 'error');
        continue;
      }
      const e = valid.event;
      const inv = invert(data, e);
      const res = applyEvent(data, e);
      if (!res.ok) {
        // Локально відхилене не потрапляє в журнал
        data.rejected.pop();
        data.eventCount--;
        this.toast(`Недостатньо прав: ${res.reason}`, 'error');
        continue;
      }
      if (inv) inverses.unshift(inv);
      applied.push(e);
    }
    return { applied, inverses };
  }

  private publish(applied: AnyEvent[], force = false): void {
    if (applied.length === 0 && !force) return;
    if (applied.length) {
      this.events.push(...applied);
      for (const e of applied) this.eventIds.add(e.id);
      this.revision++;
    }
    this.set({
      data: { ...this.state.data },
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0,
    });
    if (applied.length) {
      this.persist(applied, true, true);
      this.onLocalEvents?.(applied);
    }
  }

  private lastTs(): number {
    return this.events.length ? this.events[this.events.length - 1]!.ts : 0;
  }

  /** Події з інших пристроїв (sync / імпорт). Повертає кількість нових. */
  async receive(raw: unknown[], toOutbox = false): Promise<{ added: number; errors: string[] }> {
    const errors: string[] = [];
    const fresh: AnyEvent[] = [];
    for (const r of raw) {
      const v = validateEvent(r);
      if (!v.ok) {
        errors.push(v.error);
        continue;
      }
      if (this.eventIds.has(v.event.id)) continue;
      this.eventIds.add(v.event.id);
      fresh.push(v.event);
    }
    if (fresh.length === 0) return { added: 0, errors };
    fresh.sort(compareEvents);
    const data = this.state.data;
    let next: State;
    if (eventKey(fresh[0]!) > data.lastKey) {
      // Усі нові події пізніші — інкрементально
      for (const e of fresh) applyEvent(data, e);
      next = { ...data };
      this.events.push(...fresh);
    } else {
      // Є події «з минулого» — повний детермінований replay
      this.events.push(...fresh);
      this.events.sort(compareEvents);
      next = replay(this.events);
      this.sinceSnapshot = SNAPSHOT_EVERY; // примусово зберегти новий знімок
    }
    this.revision++;
    this.set({ data: next });
    this.persist(fresh, toOutbox);
    return { added: fresh.length, errors };
  }

  private persist(events: AnyEvent[], toOutbox: boolean, useWal = false): void {
    if (!this.storage) return;
    const storage = this.storage;
    this.sinceSnapshot += events.length;
    if (useWal) wal.append(events);
    this.persistQueue = this.persistQueue
      .then(async () => {
        await storage.addEvents(events, toOutbox);
        if (useWal) wal.remove(new Set(events.map((e) => e.id)));
        if (this.sinceSnapshot >= SNAPSHOT_EVERY) {
          this.sinceSnapshot = 0;
          await storage.saveSnapshot(structuredClone(this.state.data));
        }
        this.setSync({ pending: await storage.outboxSize() });
      })
      .catch((err) => this.toast(`Помилка збереження: ${String(err)}`, 'error'));
  }

  flush(): Promise<unknown> {
    return this.persistQueue;
  }

  /** Повністю замінює журнал (імпорт JSON із заміною / скидання). */
  async resetWith(raw: unknown[]): Promise<{ added: number; errors: string[] }> {
    await this.flush();
    await this.storage?.wipe();
    wal.write([]);
    try {
      localStorage.removeItem(ME_KEY);
    } catch {
      /* ignore */
    }
    this.events = [];
    this.eventIds.clear();
    this.undoStack = [];
    this.redoStack = [];
    this.set({ data: emptyState(), me: null, canUndo: false, canRedo: false });
    const res = await this.receive(raw, true);
    await this.flush(); // імпорт вважається завершеним лише після запису в IndexedDB
    return res;
  }
}
