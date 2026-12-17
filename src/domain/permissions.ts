// Перевірка прав для кожної події під час replay.
// Повертає null якщо дозволено, або причину відмови.
import type { AnyEvent, TaskPatch } from './events';
import { firstStatusOf, statusCategory } from './defaults';
import type { Member, Role, State, Task } from './types';

/** Події, доступні менеджерам (Lead і Admin). Події з ролями перевіряються окремо. */
const LEAD_ONLY = new Set([
  'team.update',
  'project.create',
  'project.update',
  'task.approve',
  'task.restore',
  'sprint.create',
  'sprint.start',
  'sprint.close',
  'rule.upsert',
  'rule.delete',
  'template.upsert',
  'template.delete',
]);

/** Поля, які виконавець може змінювати у своїй (не proposed) задачі. */
const ASSIGNEE_EDITABLE: (keyof TaskPatch)[] = ['descriptionMd', 'labels'];

export function memberOf(state: State, userId: string): Member | undefined {
  const m = state.team?.members[userId];
  return m && m.active ? m : undefined;
}

export function roleOf(state: State, userId: string): Role | null {
  return memberOf(state, userId)?.role ?? null;
}

/** Менеджер = Lead або Admin: роздає задачі, затверджує пропозиції, налаштовує процес. */
export function isManagerRole(role: Role | null | undefined): boolean {
  return role === 'lead' || role === 'admin';
}

/** Чи має користувач права Lead (Admin їх теж має). */
export function isLead(state: State, userId: string): boolean {
  return isManagerRole(roleOf(state, userId));
}

/** Створювати задачі (Lead — напряму, Member — як пропозицію) може будь-хто, крім Viewer. */
export function canCreateTasks(state: State, userId: string): boolean {
  const r = roleOf(state, userId);
  return r !== null && r !== 'viewer';
}

export function isAdmin(state: State, userId: string): boolean {
  return roleOf(state, userId) === 'admin';
}

/** Активні менеджери (Lead і Admin), відсортовані для детермінованих сповіщень. */
export function managerIds(state: State): string[] {
  return Object.values(state.team?.members ?? {})
    .filter((m) => m.active && isManagerRole(m.role))
    .map((m) => m.userId)
    .sort();
}

/** Ролі, які видає/змінює лише Admin. */
const PRIVILEGED: ReadonlySet<Role> = new Set(['admin', 'lead']);

/** Перевірка подій керування командою. Інваріанти (≤2 Lead, ≥1 Admin) — у reducer. */
function authorizeTeam(state: State, e: AnyEvent, role: Role): string | null {
  const admin = role === 'admin';
  const manager = isManagerRole(role);
  switch (e.type) {
    case 'team.member.add':
      if (!manager) return 'lead only';
      return !admin && PRIVILEGED.has(e.payload.role) ? 'only admin can grant lead or admin' : null;
    case 'team.member.update': {
      if (!manager) {
        // Учасник може змінити лише власні імʼя, колір і ємність — не роль.
        const self = state.team!.members[e.payload.userId];
        if (e.payload.userId !== e.actor || !self) return 'lead only';
        return e.payload.role === undefined || e.payload.role === self.role ? null : 'lead only';
      }
      if (admin) return null;
      const target = state.team!.members[e.payload.userId];
      if (!target) return null; // reducer поверне «member not found»
      const self = target.userId === e.actor;
      if (e.payload.role !== undefined && e.payload.role !== target.role) {
        if (PRIVILEGED.has(e.payload.role) || PRIVILEGED.has(target.role))
          return 'only admin can change lead or admin roles';
      }
      if (!self && PRIVILEGED.has(target.role)) return 'only admin can edit lead or admin';
      return null;
    }
    case 'team.member.remove': {
      if (!manager) return 'lead only';
      const target = state.team!.members[e.payload.userId];
      if (target && PRIVILEGED.has(target.role) && !admin) return 'only admin can remove lead or admin';
      return null;
    }
    case 'team.transferLead':
      return manager ? null : 'only lead or admin can transfer their role';
  }
  return null;
}

function canTouchTask(state: State, actor: string, t: Task): boolean {
  return isLead(state, actor) || t.assigneeId === actor || t.authorId === actor;
}

export function authorize(state: State, e: AnyEvent): string | null {
  if (e.type === 'team.create') {
    return state.team ? 'team already exists' : null;
  }
  if (!state.team) return 'no team';
  const role = roleOf(state, e.actor);
  if (!role) return 'actor is not a team member';
  if (e.type === 'inbox.read') return null;
  if (role === 'viewer') return 'viewer is read-only';
  const lead = isManagerRole(role);

  if (
    e.type === 'team.member.add' ||
    e.type === 'team.member.update' ||
    e.type === 'team.member.remove' ||
    e.type === 'team.transferLead'
  )
    return authorizeTeam(state, e, role);

  if (LEAD_ONLY.has(e.type)) return lead ? null : 'lead only';

  switch (e.type) {
    case 'filter.upsert':
    case 'filter.delete':
      return null;

    case 'task.create': {
      const p = state.projects[e.payload.projectId];
      if (!p || p.archived) return 'project missing or archived';
      if (state.tasks[e.entity]) return 'task already exists';
      if (!statusCategory(state, e.payload.status)) return 'unknown status';
      // Member лише пропонує: без статусу категорії «proposed» у workflow створювати не може.
      if (!lead && !firstStatusOf(state, 'proposed')) return 'workflow has no proposed status';
      return null; // для Member статус/виконавця нормалізує reducer
    }
  }

  // Події над існуючою задачею
  if (e.type.startsWith('task.') || e.type === 'time.log') {
    const t = state.tasks[e.entity];
    if (!t || t.deleted) return 'task not found';
    const proposed = statusCategory(state, t.status) === 'proposed';

    switch (e.type) {
      case 'task.update': {
        if (lead) return null;
        if (proposed && t.authorId === e.actor) {
          // Автор пропозиції може редагувати все, крім проєкту.
          return e.payload.projectId === undefined || e.payload.projectId === t.projectId
            ? null
            : 'cannot change project';
        }
        if (t.assigneeId !== e.actor) return 'not assignee';
        const keys = Object.keys(e.payload) as (keyof TaskPatch)[];
        const bad = keys.find((k) => !ASSIGNEE_EDITABLE.includes(k));
        return bad ? `member cannot change ${bad}` : null;
      }
      case 'task.move': {
        const toCat = statusCategory(state, e.payload.status);
        if (!toCat) return 'unknown status';
        if (lead) return null;
        if (t.assigneeId !== e.actor) return 'only assignee or lead can move';
        if (proposed || toCat === 'proposed') return 'proposed tasks need lead approval';
        if (t.status !== e.payload.status) {
          const allowed = state.team.settings.transitions[t.status];
          if (allowed && !allowed.includes(e.payload.status))
            return `transition ${t.status} → ${e.payload.status} not allowed`;
          if (toCat === 'doing' || toCat === 'review' || toCat === 'done') {
            const blocker = t.blockedBy.find((id) => {
              const b = state.tasks[id];
              return b && !b.deleted && statusCategory(state, b.status) !== 'done';
            });
            if (blocker) return 'task is blocked';
          }
        }
        return null;
      }
      case 'task.assign': {
        const target = e.payload.assigneeId;
        if (target !== null) {
          const m = memberOf(state, target);
          if (!m || m.role === 'viewer') return 'assignee must be an active member';
        }
        if (lead) return null;
        if (!state.team.settings.allowSelfAssign) return 'lead only';
        if (proposed) return 'proposed tasks need lead approval';
        if (target === e.actor && t.assigneeId === null) return null; // взяти вільну задачу
        if (target === null && t.assigneeId === e.actor) return null; // відмовитись від своєї
        return 'members can only self-assign free tasks';
      }
      case 'task.delete':
        if (lead) return null;
        return proposed && t.authorId === e.actor ? null : 'lead only';
      case 'task.comment':
        return null;
      case 'task.comment.delete': {
        const c = t.comments.find((x) => x.id === e.payload.commentId);
        if (!c) return 'comment not found';
        return lead || c.authorId === e.actor ? null : 'not comment author';
      }
      case 'task.checklist.add':
      case 'task.checklist.toggle':
      case 'task.checklist.remove':
      case 'task.link.add':
      case 'task.link.remove':
        return canTouchTask(state, e.actor, t) ? null : 'not assignee/author';
      case 'time.log':
        return lead || t.assigneeId === e.actor ? null : 'only assignee can log time';
    }
  }
  return `unhandled ${e.type}`;
}
