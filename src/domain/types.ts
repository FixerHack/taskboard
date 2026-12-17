// Модель домену: стан, що виходить після replay журналу подій.

/** admin ⊃ lead ⊃ member ⊃ viewer. Admin керує ролями; Lead — задачами. */
export type Role = 'admin' | 'lead' | 'member' | 'viewer';
/** Максимум одночасних Lead у команді (Admin не рахуються). */
export const MAX_LEADS = 2;
export type Priority = 0 | 1 | 2 | 3; // P0 — найвищий
export type StatusCategory = 'proposed' | 'backlog' | 'todo' | 'doing' | 'review' | 'done';
export type EstimateUnit = 'h' | 'pt';

export interface Member {
  userId: string;
  name: string;
  color: string;
  role: Role;
  capacityHoursPerWeek: number;
  active: boolean;
}

export interface WorkflowStatus {
  id: string;
  name: string;
  category: StatusCategory;
  wipLimit?: number;
}

export interface TeamSettings {
  allowSelfAssign: boolean;
  workflow: WorkflowStatus[];
  /** Дозволені переходи status → status[]. Відсутній ключ = дозволено все. */
  transitions: Record<string, string[]>;
  /** Скільки годин дорівнює 1 пойнт — для зведення навантаження. */
  hoursPerPoint: number;
}

export interface Team {
  id: string;
  name: string;
  members: Record<string, Member>;
  settings: TeamSettings;
  createdAt: number;
}

export interface Project {
  id: string;
  name: string;
  color: string;
  archived: boolean;
  createdAt: number;
}

export interface Estimate {
  unit: EstimateUnit;
  value: number;
}

export interface ChecklistItem {
  id: string;
  text: string;
  done: boolean;
}

export interface Comment {
  id: string;
  authorId: string;
  text: string;
  ts: number;
  deleted?: boolean;
}

export interface Link {
  id: string;
  url: string;
  title: string;
}

export type Recurrence = { every: 'day' | 'week' | 'month'; interval: number } | null;

export interface Task {
  id: string;
  projectId: string;
  title: string;
  descriptionMd: string;
  status: string;
  assigneeId: string | null;
  authorId: string;
  priority: Priority;
  labels: string[];
  dueAt: number | null;
  estimate: Estimate | null;
  parentId: string | null;
  blockedBy: string[];
  sprintId: string | null;
  milestone: boolean;
  recurrence: Recurrence;
  order: string;
  createdAt: number;
  updatedAt: number;
  startedAt: number | null;
  doneAt: number | null;
  timeSpentMs: number;
  checklist: ChecklistItem[];
  comments: Comment[];
  links: Link[];
  deleted: boolean;
}

export type SprintState = 'planned' | 'active' | 'closed';

export interface Sprint {
  id: string;
  projectId: string;
  name: string;
  startAt: number;
  endAt: number;
  state: SprintState;
  closedAt: number | null;
  /** Знімок обсягу на старті — для burndown. */
  committed: number;
}

export type RuleTrigger =
  { type: 'task.moved'; toStatus: string | null } | { type: 'task.created' } | { type: 'task.assigned' };

export type RuleAction =
  | { type: 'setAssignee'; userId: string | null }
  | { type: 'addLabel'; label: string }
  | { type: 'removeLabel'; label: string }
  | { type: 'setPriority'; priority: Priority }
  | { type: 'moveTo'; status: string }
  | { type: 'notify'; target: 'assignee' | 'lead' | 'author' };

export interface RuleCondition {
  field: 'priority' | 'label' | 'projectId' | 'assigneeId';
  op: 'eq' | 'neq' | 'has';
  value: string | number | null;
}

export interface Rule {
  id: string;
  name: string;
  enabled: boolean;
  trigger: RuleTrigger;
  conditions: RuleCondition[];
  actions: RuleAction[];
}

export type NotificationKind =
  | 'assigned'
  | 'unassigned'
  | 'due.changed'
  | 'comment'
  | 'mention'
  | 'status'
  | 'proposed'
  | 'approved'
  | 'rule'
  | 'role';

export interface Notification {
  id: string; // = id події + суфікс, детерміновано
  userId: string;
  ts: number;
  kind: NotificationKind;
  taskId: string | null;
  actor: string;
  text?: string;
  read: boolean;
}

export interface SavedFilter {
  id: string;
  name: string;
  query: TaskQuery;
}

export interface TaskQuery {
  text?: string;
  assigneeId?: string | 'none' | null;
  label?: string | null;
  priority?: Priority | null;
  status?: string | null;
  category?: StatusCategory | null;
  due?: 'overdue' | 'today' | 'week' | 'none' | null;
  projectId?: string | null;
  sprintId?: string | null;
}

export interface Template {
  id: string;
  name: string;
  task: Partial<Pick<Task, 'title' | 'descriptionMd' | 'priority' | 'labels' | 'estimate'>> & {
    checklist?: string[];
  };
}

export interface RejectedEvent {
  eventId: string;
  type: string;
  actor: string;
  reason: string;
}

export interface State {
  team: Team | null;
  projects: Record<string, Project>;
  tasks: Record<string, Task>;
  sprints: Record<string, Sprint>;
  rules: Record<string, Rule>;
  templates: Record<string, Template>;
  savedFilters: Record<string, SavedFilter>;
  notifications: Record<string, Notification[]>;
  rejected: RejectedEvent[];
  /** Ключ сортування останньої застосованої події (див. eventKey). */
  lastKey: string;
  eventCount: number;
}
