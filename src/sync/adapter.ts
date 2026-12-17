import type { AnyEvent } from '../domain/events';

/** Помилка віддаленого сховища: статус HTTP, час зняття ліміту, потреба увійти знову. */
export class SyncError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly resetAt: number | null = null,
    /** Сесія входу закінчилась — потрібна дія користувача (вхід), автоповтор не допоможе. */
    readonly needsAuth = false,
  ) {
    super(message);
  }
  get rateLimited(): boolean {
    return this.resetAt !== null;
  }
}

/** Спільний інтерфейс синхронізації (LocalOnly, GitHub, Google Таблиці). */
export interface SyncAdapter {
  /** Нові (сирі, ще не валідовані) події з віддаленого сховища. */
  pull(): Promise<unknown[]>;
  push(events: AnyEvent[]): Promise<void>;
}

/** Бекенд, яким керує SyncManager: має стан інкрементального читання, що зберігається між сесіями. */
export interface SyncBackend extends SyncAdapter {
  readonly kind: 'github' | 'sheets' | 'server';
  meta: unknown;
  /** Як часто опитувати, коли людина активна / неактивна (мс); затримка відправки. */
  readonly pollMs?: number;
  readonly idlePollMs?: number;
  readonly pushDelayMs?: number;
  /** Довге опитування: повертає нові події, щойно вони зʼявляться (або порожньо після тайм-ауту). */
  watch?(signal: AbortSignal): Promise<unknown[]>;
}

/** LocalOnly: усе лише в IndexedDB; обмін — через експорт/імпорт JSON. */
export class LocalOnlyAdapter implements SyncAdapter {
  async pull(): Promise<unknown[]> {
    return [];
  }
  async push(): Promise<void> {}
}
