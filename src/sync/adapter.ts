import type { AnyEvent } from '../domain/events';

/** Спільний інтерфейс синхронізації (LocalOnly, GitHub, у майбутньому — Supabase). */
export interface SyncAdapter {
  /** Нові (сирі, ще не валідовані) події з віддаленого сховища. */
  pull(): Promise<unknown[]>;
  push(events: AnyEvent[]): Promise<void>;
}

/** LocalOnly: усе лише в IndexedDB; обмін — через експорт/імпорт JSON. */
export class LocalOnlyAdapter implements SyncAdapter {
  async pull(): Promise<unknown[]> {
    return [];
  }
  async push(): Promise<void> {}
}
