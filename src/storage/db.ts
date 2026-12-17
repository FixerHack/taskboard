// IndexedDB: журнал подій, черга на відправку (outbox), знімки стану, key-value налаштування.
import { openDB, unwrap, type DBSchema, type IDBPDatabase } from 'idb';
import type { AnyEvent } from '../domain/events';
import { eventKey } from '../domain/events';
import { emptyState } from '../domain/defaults';
import { replay } from '../domain/reducer';
import type { State } from '../domain/types';

interface Schema extends DBSchema {
  events: { key: string; value: AnyEvent };
  outbox: { key: string; value: { id: string } };
  kv: { key: string; value: unknown };
}

export interface Snapshot {
  state: State;
  lastKey: string;
  savedAt: number;
}

export class Storage {
  private constructor(private db: IDBPDatabase<Schema>) {}

  static async open(name = 'taskboard'): Promise<Storage> {
    const db = await openDB<Schema>(name, 1, {
      upgrade(db) {
        db.createObjectStore('events', { keyPath: 'id' });
        db.createObjectStore('outbox', { keyPath: 'id' });
        db.createObjectStore('kv');
      },
    });
    return new Storage(db);
  }

  async allEvents(): Promise<AnyEvent[]> {
    return this.db.getAll('events');
  }

  /**
   * Додає події (ідемпотентно). Повертає лише ті, яких ще не було.
   * Усі запити ставляться синхронно, без await між ними: транзакція комітиться
   * за кілька мс, і швидке перезавантаження сторінки не встигає її перервати.
   */
  async addEvents(events: AnyEvent[], toOutbox: boolean): Promise<AnyEvent[]> {
    const tx = unwrap(this.db.transaction(['events', 'outbox'], 'readwrite'));
    const evs = tx.objectStore('events');
    const out = tx.objectStore('outbox');
    const fresh: AnyEvent[] = [];
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    });
    for (const e of events) {
      const req = evs.add(e);
      req.onsuccess = () => {
        fresh.push(e);
        if (toOutbox) out.put({ id: e.id });
      };
      req.onerror = (ev) => {
        // Подія вже є (ConstraintError) — не переривати всю транзакцію.
        if (req.error?.name === 'ConstraintError') {
          ev.preventDefault();
          ev.stopPropagation();
        }
      };
    }
    await done;
    return fresh;
  }

  async outbox(): Promise<AnyEvent[]> {
    const ids = await this.db.getAllKeys('outbox');
    const res: AnyEvent[] = [];
    for (const id of ids) {
      const e = await this.db.get('events', id);
      if (e) res.push(e);
    }
    return res;
  }

  async outboxSize(): Promise<number> {
    return this.db.count('outbox');
  }

  async clearOutbox(ids: string[]): Promise<void> {
    const tx = this.db.transaction('outbox', 'readwrite');
    for (const id of ids) await tx.store.delete(id);
    await tx.done;
  }

  async get<T>(key: string): Promise<T | undefined> {
    return (await this.db.get('kv', key)) as T | undefined;
  }

  async set(key: string, value: unknown): Promise<void> {
    await this.db.put('kv', value, key);
  }

  async del(key: string): Promise<void> {
    await this.db.delete('kv', key);
  }

  async saveSnapshot(state: State): Promise<void> {
    const snap: Snapshot = { state, lastKey: state.lastKey, savedAt: Date.now() };
    await this.set('snapshot', snap);
  }

  /**
   * Завантажує стан: знімок + події після нього.
   * Якщо знімок не узгоджується з журналом (пізні події з минулого) — повний replay.
   */
  async loadState(): Promise<{ state: State; events: AnyEvent[]; fromSnapshot: boolean }> {
    const events = await this.allEvents();
    const snap = await this.get<Snapshot>('snapshot');
    if (snap) {
      const older = events.filter((e) => eventKey(e) <= snap.lastKey);
      if (older.length === snap.state.eventCount) {
        const newer = events.filter((e) => eventKey(e) > snap.lastKey);
        return { state: replay(newer, snap.state), events, fromSnapshot: true };
      }
    }
    return { state: replay(events, emptyState()), events, fromSnapshot: false };
  }

  /** Повне очищення локальних даних (вихід / скидання). */
  async wipe(): Promise<void> {
    const tx = this.db.transaction(['events', 'outbox', 'kv'], 'readwrite');
    await Promise.all([
      tx.objectStore('events').clear(),
      tx.objectStore('outbox').clear(),
      tx.objectStore('kv').clear(),
    ]);
    await tx.done;
  }
}
