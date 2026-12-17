import type { SyncManager } from '../sync/manager';

/** Сервіси, що живуть увесь час роботи застосунку. */
export const services: { sync: SyncManager | null } = { sync: null };
