// Перевірка прав у UI тією ж функцією, що й при replay — UI і журнал не розходяться.
import { authorize } from '../domain/permissions';
import type { AnyEvent } from '../domain/events';
import type { AnyDraft } from '../domain/undo';
import type { State } from '../domain/types';

export function can(state: State, me: string | null, draft: AnyDraft): boolean {
  if (!me) return false;
  const e = { id: 'probe', ts: Date.now(), actor: me, v: 1, ...draft } as AnyEvent;
  return authorize(state, e) === null;
}
