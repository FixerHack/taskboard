import type { State, StatusCategory, Task, TeamSettings, WorkflowStatus } from './types';

export const DEFAULT_WORKFLOW: WorkflowStatus[] = [
  { id: 'proposed', name: 'Proposed', category: 'proposed' },
  { id: 'backlog', name: 'Backlog', category: 'backlog' },
  { id: 'todo', name: 'To Do', category: 'todo' },
  { id: 'in_progress', name: 'In Progress', category: 'doing' },
  { id: 'review', name: 'Review', category: 'review' },
  { id: 'done', name: 'Done', category: 'done' },
];

export const DEFAULT_SETTINGS: TeamSettings = {
  allowSelfAssign: false,
  workflow: DEFAULT_WORKFLOW,
  transitions: {},
  hoursPerPoint: 4,
};

// Кольори учасників = категоріальні слоти валідованої палітри (у фіксованому порядку).
export const MEMBER_COLORS = [
  '#257de0',
  '#f47230',
  '#00b894',
  '#f2a600',
  '#ee7fac',
  '#008a17',
  '#6a4ce2',
  '#ec4647',
];

export function emptyState(): State {
  return {
    team: null,
    projects: {},
    tasks: {},
    sprints: {},
    rules: {},
    templates: {},
    savedFilters: {},
    notifications: {},
    rejected: [],
    lastKey: '',
    eventCount: 0,
  };
}

export function statusCategory(state: State, statusId: string): StatusCategory | undefined {
  return state.team?.settings.workflow.find((s) => s.id === statusId)?.category;
}

export function firstStatusOf(state: State, cat: StatusCategory): string | undefined {
  return state.team?.settings.workflow.find((s) => s.category === cat)?.id;
}

export function isDone(state: State, t: Task): boolean {
  return statusCategory(state, t.status) === 'done';
}

/** Оцінка задачі в годинах (пойнти перераховуються за налаштуванням команди). */
export function estimateHours(state: State, t: Pick<Task, 'estimate'>): number {
  if (!t.estimate) return 0;
  const hpp = state.team?.settings.hoursPerPoint ?? 4;
  return t.estimate.unit === 'h' ? t.estimate.value : t.estimate.value * hpp;
}
