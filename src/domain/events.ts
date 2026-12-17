import type {
  Estimate,
  Link,
  Priority,
  Recurrence,
  Role,
  Rule,
  SavedFilter,
  Sprint,
  TeamSettings,
  Template,
} from './types';

/** Поля задачі, які можна змінювати через task.update. */
export interface TaskPatch {
  title?: string;
  descriptionMd?: string;
  priority?: Priority;
  labels?: string[];
  dueAt?: number | null;
  estimate?: Estimate | null;
  parentId?: string | null;
  blockedBy?: string[];
  sprintId?: string | null;
  milestone?: boolean;
  recurrence?: Recurrence;
  projectId?: string;
}

export interface PayloadMap {
  'team.create': { name: string; leadName: string; color: string; settings?: Partial<TeamSettings> };
  'team.update': { name?: string; settings?: Partial<TeamSettings> };
  'team.member.add': {
    userId: string;
    name: string;
    role: Role;
    capacityHoursPerWeek: number;
    color: string;
  };
  'team.member.update': {
    userId: string;
    name?: string;
    color?: string;
    role?: Role;
    capacityHoursPerWeek?: number;
  };
  'team.member.remove': { userId: string };
  /** Актор передає свою роль (Lead або Admin) іншому й стає Member. */
  'team.transferLead': { userId: string };

  'project.create': { name: string; color: string };
  'project.update': { name?: string; color?: string; archived?: boolean };

  'task.create': TaskPatch & {
    projectId: string;
    title: string;
    status: string;
    order: string;
    assigneeId?: string | null;
    checklist?: string[];
  };
  'task.update': TaskPatch;
  'task.move': { status: string; order: string };
  'task.assign': { assigneeId: string | null };
  'task.approve': { status: string };
  'task.delete': Record<string, never>;
  'task.restore': Record<string, never>;
  'task.comment': { commentId: string; text: string };
  'task.comment.delete': { commentId: string };
  'task.checklist.add': { itemId: string; text: string };
  'task.checklist.toggle': { itemId: string; done: boolean };
  'task.checklist.remove': { itemId: string };
  'task.link.add': Link;
  'task.link.remove': { linkId: string };
  'time.log': { ms: number; note?: string };

  'sprint.create': Pick<Sprint, 'projectId' | 'name' | 'startAt' | 'endAt'>;
  'sprint.start': Record<string, never>;
  'sprint.close': { carryOverTo: string | null };

  'rule.upsert': Omit<Rule, 'id'>;
  'rule.delete': Record<string, never>;

  'template.upsert': Omit<Template, 'id'>;
  'template.delete': Record<string, never>;

  'filter.upsert': Omit<SavedFilter, 'id'>;
  'filter.delete': Record<string, never>;

  'inbox.read': { ids: string[] };
}

export type EventType = keyof PayloadMap;

export interface BaseEvent<T extends EventType = EventType> {
  /** ULID: сортується за часом. */
  id: string;
  ts: number;
  actor: string;
  type: T;
  /** id сутності, якої стосується подія. */
  entity: string;
  payload: PayloadMap[T];
  v: 1;
}

export type AnyEvent = { [K in EventType]: BaseEvent<K> }[EventType];

export const EVENT_TYPES = new Set<string>([
  'team.create',
  'team.update',
  'team.member.add',
  'team.member.update',
  'team.member.remove',
  'team.transferLead',
  'project.create',
  'project.update',
  'task.create',
  'task.update',
  'task.move',
  'task.assign',
  'task.approve',
  'task.delete',
  'task.restore',
  'task.comment',
  'task.comment.delete',
  'task.checklist.add',
  'task.checklist.toggle',
  'task.checklist.remove',
  'task.link.add',
  'task.link.remove',
  'time.log',
  'sprint.create',
  'sprint.start',
  'sprint.close',
  'rule.upsert',
  'rule.delete',
  'template.upsert',
  'template.delete',
  'filter.upsert',
  'filter.delete',
  'inbox.read',
] satisfies EventType[]);

/**
 * Глобальний порядок подій: за ts, потім за id.
 * Однаковий у всіх клієнтів незалежно від порядку отримання.
 */
export function eventKey(e: { ts: number; id: string }): string {
  return e.ts.toString(36).padStart(10, '0') + ':' + e.id;
}

export function compareEvents(a: { ts: number; id: string }, b: { ts: number; id: string }): number {
  if (a.ts !== b.ts) return a.ts - b.ts;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function sortEvents<T extends { ts: number; id: string }>(events: T[]): T[] {
  return events.sort(compareEvents);
}
