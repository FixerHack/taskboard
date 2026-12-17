// Undo/redo на рівні подій: для події обчислюємо обернену подію за станом ДО її застосування.
import type { AnyEvent, EventType, PayloadMap, TaskPatch } from './events';
import type { State } from './types';

export interface EventDraft<T extends EventType = EventType> {
  type: T;
  entity: string;
  payload: PayloadMap[T];
}

export type AnyDraft = { [K in EventType]: EventDraft<K> }[EventType];

export function invert(state: State, e: AnyEvent): AnyDraft | null {
  const t = state.tasks[e.entity];
  switch (e.type) {
    case 'task.create':
      return { type: 'task.delete', entity: e.entity, payload: {} };
    case 'task.delete':
      return { type: 'task.restore', entity: e.entity, payload: {} };
    case 'task.restore':
      return { type: 'task.delete', entity: e.entity, payload: {} };
    case 'task.update': {
      if (!t) return null;
      const prev: Record<string, unknown> = {};
      for (const k of Object.keys(e.payload) as (keyof TaskPatch)[]) prev[k] = t[k];
      return { type: 'task.update', entity: e.entity, payload: prev as TaskPatch };
    }
    case 'task.move':
    case 'task.approve':
      return t
        ? { type: 'task.move', entity: e.entity, payload: { status: t.status, order: t.order } }
        : null;
    case 'task.assign':
      return t ? { type: 'task.assign', entity: e.entity, payload: { assigneeId: t.assigneeId } } : null;
    case 'task.comment':
      return { type: 'task.comment.delete', entity: e.entity, payload: { commentId: e.payload.commentId } };
    case 'task.checklist.add':
      return { type: 'task.checklist.remove', entity: e.entity, payload: { itemId: e.payload.itemId } };
    case 'task.checklist.toggle':
      return {
        type: 'task.checklist.toggle',
        entity: e.entity,
        payload: { itemId: e.payload.itemId, done: !e.payload.done },
      };
    case 'task.checklist.remove': {
      const item = t?.checklist.find((c) => c.id === e.payload.itemId);
      return item
        ? { type: 'task.checklist.add', entity: e.entity, payload: { itemId: item.id, text: item.text } }
        : null;
    }
    case 'task.link.add':
      return { type: 'task.link.remove', entity: e.entity, payload: { linkId: e.payload.id } };
    case 'task.link.remove': {
      const l = t?.links.find((x) => x.id === e.payload.linkId);
      return l ? { type: 'task.link.add', entity: e.entity, payload: { ...l } } : null;
    }
    case 'project.update': {
      const p = state.projects[e.entity];
      if (!p) return null;
      const prev: Record<string, unknown> = {};
      for (const k of Object.keys(e.payload)) prev[k] = (p as unknown as Record<string, unknown>)[k];
      return { type: 'project.update', entity: e.entity, payload: prev };
    }
    default:
      return null;
  }
}
