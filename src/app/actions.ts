// Фабрики чернеток подій для UI.
import { keyBetween } from '../domain/fractional-index';
import { shortId, ulid } from '../domain/ulid';
import type { AnyDraft } from '../domain/undo';
import type { TaskPatch } from '../domain/events';
import type { State, Task } from '../domain/types';
import { byOrder } from './selectors';

export function columnTasks(s: State, projectId: string | null, status: string): Task[] {
  return Object.values(s.tasks)
    .filter((t) => !t.deleted && t.status === status && (projectId === null || t.projectId === projectId))
    .sort(byOrder);
}

/** Ключ порядку для вставки на позицію index у колонці (без самої задачі). */
export function orderAt(list: Task[], index: number, excludeId?: string): string {
  const l = excludeId ? list.filter((t) => t.id !== excludeId) : list;
  index = Math.max(0, Math.min(index, l.length));
  const before = l[index - 1]?.order ?? null;
  const after = l[index]?.order ?? null;
  return keyBetween(before, after !== null && before !== null && after <= before ? null : after);
}

export function createTaskDraft(
  s: State,
  input: { projectId: string; title: string; status: string; assigneeId?: string | null } & TaskPatch & {
      checklist?: string[];
    },
): AnyDraft {
  const col = columnTasks(s, input.projectId, input.status);
  const order = keyBetween(col[col.length - 1]?.order ?? null, null);
  return { type: 'task.create', entity: ulid(), payload: { ...input, order } };
}

/** Та сама задача — окремою копією кожному з assignees (опція «Всім»). */
export function createTaskForEachDrafts(
  s: State,
  input: Parameters<typeof createTaskDraft>[1],
  assignees: string[],
): AnyDraft[] {
  const col = columnTasks(s, input.projectId, input.status);
  let prev = col[col.length - 1]?.order ?? null;
  return assignees.map((assigneeId) => {
    const order = keyBetween(prev, null);
    prev = order;
    return { type: 'task.create', entity: ulid(), payload: { ...input, assigneeId, order } };
  });
}

export function moveDraft(s: State, task: Task, status: string, index: number): AnyDraft {
  const col = columnTasks(s, task.projectId, status);
  return { type: 'task.move', entity: task.id, payload: { status, order: orderAt(col, index, task.id) } };
}

export const updateDraft = (id: string, patch: TaskPatch): AnyDraft => ({
  type: 'task.update',
  entity: id,
  payload: patch,
});
export const assignDraft = (id: string, assigneeId: string | null): AnyDraft => ({
  type: 'task.assign',
  entity: id,
  payload: { assigneeId },
});
export const commentDraft = (id: string, text: string): AnyDraft => ({
  type: 'task.comment',
  entity: id,
  payload: { commentId: shortId(), text },
});
