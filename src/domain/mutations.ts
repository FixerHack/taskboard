// Спільні мутації стану, які використовують reducer і правила.
import { firstStatusOf, statusCategory } from './defaults';
import type { Notification, NotificationKind, State, Task } from './types';

const MAX_NOTIFICATIONS = 300;

export function notify(
  state: State,
  e: { id: string; ts: number; actor: string },
  userId: string | null | undefined,
  kind: NotificationKind,
  taskId: string | null,
  text?: string,
): void {
  if (!userId || userId === e.actor) return;
  if (!state.team?.members[userId]?.active) return;
  const list = state.notifications[userId] ?? [];
  const id = `${e.id}:${userId}:${kind}`;
  if (list.some((n) => n.id === id)) return;
  const n: Notification = { id, userId, ts: e.ts, kind, taskId, actor: e.actor, read: false };
  if (text !== undefined) n.text = text;
  const next = [...list, n];
  if (next.length > MAX_NOTIFICATIONS) next.splice(0, next.length - MAX_NOTIFICATIONS);
  state.notifications[userId] = next;
}

export function putTask(state: State, t: Task): void {
  state.tasks[t.id] = t;
}

export function updTask(state: State, id: string, patch: Partial<Task>, ts: number): Task {
  const t = { ...state.tasks[id]!, ...patch, updatedAt: ts };
  putTask(state, t);
  return t;
}

/** Застосовує зміну статусу з побічними ефектами (doneAt, startedAt, повторення). */
export function setStatus(
  state: State,
  task: Task,
  status: string,
  order: string,
  e: { id: string; ts: number },
): Task {
  const fromCat = statusCategory(state, task.status);
  const toCat = statusCategory(state, status);
  const patch: Partial<Task> = { status, order };
  if (toCat === 'done' && fromCat !== 'done') patch.doneAt = e.ts;
  if (toCat !== 'done') patch.doneAt = null;
  if ((toCat === 'doing' || toCat === 'review' || toCat === 'done') && task.startedAt === null)
    patch.startedAt = e.ts;
  const t = updTask(state, task.id, patch, e.ts);
  if (toCat === 'done' && fromCat !== 'done' && t.recurrence) spawnRecurring(state, t, e);
  return t;
}

function addInterval(ts: number, every: 'day' | 'week' | 'month', n: number): number {
  const d = new Date(ts);
  if (every === 'day') d.setUTCDate(d.getUTCDate() + n);
  else if (every === 'week') d.setUTCDate(d.getUTCDate() + 7 * n);
  else d.setUTCMonth(d.getUTCMonth() + n);
  return d.getTime();
}

function spawnRecurring(state: State, t: Task, e: { id: string; ts: number }): void {
  const r = t.recurrence!;
  const id = `${t.id}~${e.id.slice(-8)}`;
  if (state.tasks[id]) return;
  const todo = firstStatusOf(state, 'todo') ?? t.status;
  putTask(state, {
    ...t,
    id,
    status: todo,
    dueAt: addInterval(t.dueAt ?? e.ts, r.every, r.interval),
    createdAt: e.ts,
    updatedAt: e.ts,
    startedAt: null,
    doneAt: null,
    timeSpentMs: 0,
    checklist: t.checklist.map((c) => ({ ...c, done: false })),
    comments: [],
  });
  // Попередній екземпляр більше не повторюється — повторення «переходить» на новий.
  state.tasks[t.id] = { ...state.tasks[t.id]!, recurrence: null };
}
