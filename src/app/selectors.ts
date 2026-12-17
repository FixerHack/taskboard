// Мемоізовані селектори. Ключ мемоізації — обʼєкт стану (новий після кожної зміни).
import { estimateHours, statusCategory } from '../domain/defaults';
import type { Member, State, Task, TaskQuery } from '../domain/types';

function memo<R>(fn: (s: State) => R): (s: State) => R {
  let lastS: State | null = null;
  let lastR: R;
  return (s) => {
    if (s !== lastS) {
      lastR = fn(s);
      lastS = s;
    }
    return lastR;
  };
}

export const liveTasks = memo((s: State) =>
  Object.values(s.tasks)
    .filter((t) => !t.deleted && !s.projects[t.projectId]?.archived)
    .sort(byOrder),
);

export function byOrder(a: Task, b: Task): number {
  return a.order < b.order ? -1 : a.order > b.order ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

const ROLE_RANK: Record<Member['role'], number> = { admin: 0, lead: 1, member: 2, viewer: 3 };

export const activeMembers = memo((s: State): Member[] =>
  Object.values(s.team?.members ?? {})
    .filter((m) => m.active)
    .sort((a, b) => ROLE_RANK[a.role] - ROLE_RANK[b.role] || a.name.localeCompare(b.name)),
);

export const assignableMembers = memo((s: State): Member[] =>
  activeMembers(s).filter((m) => m.role !== 'viewer'),
);

export const allLabels = memo((s: State): string[] => {
  const set = new Set<string>();
  for (const t of Object.values(s.tasks)) if (!t.deleted) for (const l of t.labels) set.add(l);
  return [...set].sort();
});

export const projectList = memo((s: State) =>
  Object.values(s.projects).sort((a, b) => a.createdAt - b.createdAt),
);

/** Більше одного активного проєкту — тоді інтерфейс показує проєкти; інакше працюємо як «один відділ». */
export const hasManyProjects = (s: State): boolean =>
  Object.values(s.projects).filter((p) => !p.archived).length > 1;

const DAY = 86_400_000;

export function startOfDay(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function isOverdue(s: State, t: Task, now = Date.now()): boolean {
  return t.dueAt !== null && t.dueAt < now && statusCategory(s, t.status) !== 'done';
}

/** «Терміново»: дедлайн < 24 год і задача не Done (обчислюється, а не зберігається — детермінізм replay). */
export function isDueSoon(s: State, t: Task, now = Date.now()): boolean {
  return t.dueAt !== null && t.dueAt >= now && t.dueAt - now < DAY && statusCategory(s, t.status) !== 'done';
}

export function matchesQuery(s: State, t: Task, q: TaskQuery, now = Date.now()): boolean {
  if (q.projectId && t.projectId !== q.projectId) return false;
  if (q.sprintId && t.sprintId !== q.sprintId) return false;
  if (q.status && t.status !== q.status) return false;
  if (q.category && statusCategory(s, t.status) !== q.category) return false;
  if (q.priority !== undefined && q.priority !== null && t.priority !== q.priority) return false;
  if (q.label && !t.labels.includes(q.label)) return false;
  if (q.assigneeId === 'none' && t.assigneeId !== null) return false;
  if (q.assigneeId && q.assigneeId !== 'none' && t.assigneeId !== q.assigneeId) return false;
  if (q.due) {
    const sod = startOfDay(now);
    if (q.due === 'none' && t.dueAt !== null) return false;
    if (q.due === 'overdue' && !isOverdue(s, t, now)) return false;
    if (q.due === 'today' && (t.dueAt === null || t.dueAt < sod || t.dueAt >= sod + DAY)) return false;
    if (q.due === 'week' && (t.dueAt === null || t.dueAt < sod || t.dueAt >= sod + 7 * DAY)) return false;
  }
  if (q.text) {
    const needle = q.text.toLowerCase();
    if (
      !t.title.toLowerCase().includes(needle) &&
      !t.descriptionMd.toLowerCase().includes(needle) &&
      !t.labels.some((l) => l.includes(needle))
    )
      return false;
  }
  return true;
}

export function filterTasks(s: State, q: TaskQuery): Task[] {
  return liveTasks(s).filter((t) => matchesQuery(s, t, q));
}

export function queryFromParams(p: URLSearchParams): TaskQuery {
  const q: TaskQuery = {};
  const text = p.get('q');
  if (text) q.text = text;
  const a = p.get('assignee');
  if (a) q.assigneeId = a;
  const l = p.get('label');
  if (l) q.label = l;
  const pr = p.get('priority');
  if (pr !== null && pr !== '') q.priority = Number(pr) as 0;
  const st = p.get('status');
  if (st) q.status = st;
  const cat = p.get('cat');
  if (cat) q.category = cat as TaskQuery['category'];
  const due = p.get('due');
  if (due) q.due = due as TaskQuery['due'];
  const sp = p.get('sprint');
  if (sp) q.sprintId = sp;
  return q;
}

export function queryToParams(q: TaskQuery): Record<string, string | null> {
  return {
    q: q.text || null,
    assignee: q.assigneeId ?? null,
    label: q.label ?? null,
    priority: q.priority !== undefined && q.priority !== null ? String(q.priority) : null,
    status: q.status ?? null,
    cat: q.category ?? null,
    due: q.due ?? null,
    sprint: q.sprintId ?? null,
  };
}

/** Відкрите навантаження учасника (години estimate незакритих задач). */
export const openLoadByMember = memo((s: State): Record<string, { count: number; hours: number }> => {
  const res: Record<string, { count: number; hours: number }> = {};
  for (const t of liveTasks(s)) {
    if (!t.assigneeId) continue;
    const cat = statusCategory(s, t.status);
    if (cat === 'done' || cat === 'proposed') continue;
    const r = (res[t.assigneeId] ??= { count: 0, hours: 0 });
    r.count++;
    r.hours += estimateHours(s, t);
  }
  return res;
});

export function loadColor(pct: number): 'ok' | 'warn' | 'over' {
  return pct > 100 ? 'over' : pct >= 80 ? 'warn' : 'ok';
}
