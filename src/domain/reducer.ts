// Reducer / replay: детерміновано перетворює журнал подій на стан.
// Колекції змінюються на місці (швидкий replay), але кожна змінена сутність
// замінюється новим обʼєктом — UI порівнює сутності за посиланням.
import { DEFAULT_SETTINGS, emptyState, firstStatusOf, statusCategory } from './defaults';
import { notify, putTask, setStatus, updTask } from './mutations';
import { compareEvents, eventKey, type AnyEvent, type BaseEvent, type TaskPatch } from './events';
import { authorize, isLead, isManagerRole, managerIds, memberOf } from './permissions';
import { applyRules } from './rules';
import { MAX_LEADS, type Member, type State, type Task } from './types';

const MAX_REJECTED = 500;

export type ApplyResult = { ok: true } | { ok: false; reason: string };

function newTask(e: BaseEvent<'task.create'>, status: string, assigneeId: string | null): Task {
  const p = e.payload;
  return {
    id: e.entity,
    projectId: p.projectId,
    title: p.title,
    descriptionMd: p.descriptionMd ?? '',
    status,
    assigneeId,
    authorId: e.actor,
    priority: p.priority ?? 2,
    labels: p.labels ?? [],
    dueAt: p.dueAt ?? null,
    estimate: p.estimate ?? null,
    parentId: p.parentId ?? null,
    blockedBy: p.blockedBy ?? [],
    sprintId: p.sprintId ?? null,
    milestone: p.milestone ?? false,
    recurrence: p.recurrence ?? null,
    order: p.order,
    createdAt: e.ts,
    updatedAt: e.ts,
    startedAt: null,
    doneAt: null,
    timeSpentMs: 0,
    checklist: (p.checklist ?? []).map((text, i) => ({ id: `${e.id}-c${i}`, text, done: false })),
    comments: [],
    links: [],
    deleted: false,
  };
}

function cleanPatch(p: TaskPatch): Partial<Task> {
  const out: Partial<Task> = {};
  for (const [k, v] of Object.entries(p)) if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  if (out.labels) out.labels = [...new Set(out.labels.map((l) => l.trim()).filter(Boolean))];
  return out;
}

function mentions(state: State, text: string): string[] {
  const ids = new Set<string>();
  for (const m of text.matchAll(/@([a-z0-9][a-z0-9._-]*)/gi)) {
    const id = m[1]!.toLowerCase();
    if (state.team?.members[id]) ids.add(id);
  }
  return [...ids];
}

/** Інваріанти ролей: щонайменше один Admin і не більше MAX_LEADS Lead. */
function roleInvariant(members: Record<string, Member>): string | null {
  let admins = 0;
  let leads = 0;
  for (const m of Object.values(members)) {
    if (!m.active) continue;
    if (m.role === 'admin') admins++;
    else if (m.role === 'lead') leads++;
  }
  if (admins === 0) return 'team needs at least one admin';
  if (leads > MAX_LEADS) return `at most ${MAX_LEADS} leads`;
  return null;
}

function unassignAll(state: State, userId: string, ts: number): void {
  for (const t of Object.values(state.tasks)) {
    if (t.assigneeId === userId && !t.deleted) updTask(state, t.id, { assigneeId: null }, ts);
  }
}

/** Сповіщення всім менеджерам (Lead і Admin), крім актора. */
function notifyManagers(
  state: State,
  e: AnyEvent,
  kind: Parameters<typeof notify>[3],
  taskId: string,
  text: string,
): void {
  for (const id of managerIds(state)) notify(state, e, id, kind, taskId, text);
}

/** Безпосереднє застосування (після authorize). Повертає причину відмови для неіснуючих сутностей. */
function mutate(state: State, e: AnyEvent): string | null {
  switch (e.type) {
    case 'team.create': {
      state.team = {
        id: e.entity,
        name: e.payload.name,
        createdAt: e.ts,
        settings: { ...DEFAULT_SETTINGS, ...e.payload.settings },
        members: {
          [e.actor]: {
            userId: e.actor,
            name: e.payload.leadName,
            color: e.payload.color,
            role: 'admin', // творець команди — Admin (має й усі права Lead)
            capacityHoursPerWeek: 0, // 0 = не вказано
            active: true,
          },
        },
      };
      return null;
    }
    case 'team.update': {
      const team = state.team!;
      const settings = { ...team.settings, ...e.payload.settings };
      if (settings.workflow.length === 0) return 'workflow cannot be empty';
      state.team = { ...team, name: e.payload.name ?? team.name, settings };
      return null;
    }
    case 'team.member.add': {
      const team = state.team!;
      const ex = team.members[e.payload.userId];
      if (ex?.active) return 'member exists';
      const members = { ...team.members, [e.payload.userId]: { ...e.payload, active: true } };
      const bad = roleInvariant(members);
      if (bad) return bad;
      state.team = { ...team, members };
      return null;
    }
    case 'team.member.update': {
      const team = state.team!;
      const m = team.members[e.payload.userId];
      if (!m) return 'member not found';
      const { userId: _u, ...rest } = e.payload;
      const next = { ...m, ...cleanPatch(rest as TaskPatch) } as typeof m;
      const members = { ...team.members, [m.userId]: next };
      const bad = roleInvariant(members);
      if (bad) return bad;
      state.team = { ...team, members };
      if (next.role === 'viewer' && m.role !== 'viewer') unassignAll(state, m.userId, e.ts);
      return null;
    }
    case 'team.member.remove': {
      const team = state.team!;
      const m = team.members[e.payload.userId];
      if (!m || !m.active) return 'member not found';
      const members = { ...team.members, [m.userId]: { ...m, active: false } };
      const bad = roleInvariant(members);
      if (bad) return bad;
      state.team = { ...team, members };
      unassignAll(state, m.userId, e.ts);
      return null;
    }
    case 'team.transferLead': {
      const team = state.team!;
      const from = team.members[e.actor]!;
      const to = team.members[e.payload.userId];
      if (!to || !to.active) return 'member not found';
      if (to.userId === from.userId) return 'cannot transfer to yourself';
      if (isManagerRole(to.role)) return 'target already has lead or admin role';
      const members = {
        ...team.members,
        [from.userId]: { ...from, role: 'member' as const },
        [to.userId]: { ...to, role: from.role },
      };
      const bad = roleInvariant(members);
      if (bad) return bad;
      state.team = { ...team, members };
      notify(state, e, to.userId, 'role', null, from.role);
      return null;
    }
    case 'project.create':
      if (state.projects[e.entity]) return 'project exists';
      state.projects[e.entity] = {
        id: e.entity,
        name: e.payload.name,
        color: e.payload.color,
        archived: false,
        createdAt: e.ts,
      };
      return null;
    case 'project.update': {
      const p = state.projects[e.entity];
      if (!p) return 'project not found';
      state.projects[e.entity] = { ...p, ...cleanPatch(e.payload as TaskPatch) } as typeof p;
      return null;
    }

    case 'task.create': {
      const lead = isLead(state, e.actor);
      let status = e.payload.status;
      let assignee = e.payload.assigneeId ?? null;
      if (!lead) {
        // Member лише пропонує: статус Proposed, без виконавця.
        status = firstStatusOf(state, 'proposed') ?? status;
        assignee = null;
      } else if (assignee && (!memberOf(state, assignee) || memberOf(state, assignee)!.role === 'viewer')) {
        assignee = null;
      }
      const t = newTask(e, status, assignee);
      putTask(state, t);
      if (statusCategory(state, status) === 'proposed') notifyManagers(state, e, 'proposed', t.id, t.title);
      if (assignee) notify(state, e, assignee, 'assigned', t.id, t.title);
      return null;
    }
    case 'task.update': {
      const t = state.tasks[e.entity]!;
      if (e.payload.projectId && !state.projects[e.payload.projectId]) return 'project not found';
      if (e.payload.blockedBy?.includes(t.id)) return 'task cannot block itself';
      if (e.payload.parentId === t.id) return 'task cannot be its own parent';
      const next = updTask(state, t.id, cleanPatch(e.payload), e.ts);
      if (e.payload.dueAt !== undefined && e.payload.dueAt !== t.dueAt)
        notify(state, e, next.assigneeId, 'due.changed', t.id, next.title);
      return null;
    }
    case 'task.move': {
      const t = state.tasks[e.entity]!;
      const changed = t.status !== e.payload.status;
      const next = setStatus(state, t, e.payload.status, e.payload.order, e);
      if (changed) {
        notify(state, e, t.authorId, 'status', t.id, next.status);
        if (!isLead(state, e.actor)) notifyManagers(state, e, 'status', t.id, next.status);
      }
      return null;
    }
    case 'task.assign': {
      const t = state.tasks[e.entity]!;
      if (t.assigneeId === e.payload.assigneeId) return null;
      updTask(state, t.id, { assigneeId: e.payload.assigneeId }, e.ts);
      notify(state, e, t.assigneeId, 'unassigned', t.id, t.title);
      notify(state, e, e.payload.assigneeId, 'assigned', t.id, t.title);
      return null;
    }
    case 'task.approve': {
      const t = state.tasks[e.entity]!;
      if (statusCategory(state, t.status) !== 'proposed') return 'task is not proposed';
      const cat = statusCategory(state, e.payload.status);
      if (!cat || cat === 'proposed') return 'bad target status';
      setStatus(state, t, e.payload.status, t.order, e);
      notify(state, e, t.authorId, 'approved', t.id, t.title);
      return null;
    }
    case 'task.delete':
      updTask(state, e.entity, { deleted: true }, e.ts);
      return null;
    case 'task.restore': {
      const t = state.tasks[e.entity];
      if (!t) return 'task not found';
      updTask(state, e.entity, { deleted: false }, e.ts);
      return null;
    }
    case 'task.comment': {
      const t = state.tasks[e.entity]!;
      if (t.comments.some((c) => c.id === e.payload.commentId)) return 'duplicate comment';
      updTask(
        state,
        t.id,
        {
          comments: [
            ...t.comments,
            { id: e.payload.commentId, authorId: e.actor, text: e.payload.text, ts: e.ts },
          ],
        },
        e.ts,
      );
      const mentioned = mentions(state, e.payload.text);
      for (const u of mentioned) notify(state, e, u, 'mention', t.id, e.payload.text.slice(0, 140));
      for (const u of new Set([t.assigneeId, t.authorId]))
        if (u && !mentioned.includes(u)) notify(state, e, u, 'comment', t.id, e.payload.text.slice(0, 140));
      return null;
    }
    case 'task.comment.delete': {
      const t = state.tasks[e.entity]!;
      updTask(
        state,
        t.id,
        {
          comments: t.comments.map((c) =>
            c.id === e.payload.commentId ? { ...c, text: '', deleted: true } : c,
          ),
        },
        e.ts,
      );
      return null;
    }
    case 'task.checklist.add': {
      const t = state.tasks[e.entity]!;
      if (t.checklist.some((c) => c.id === e.payload.itemId)) return 'duplicate item';
      updTask(
        state,
        t.id,
        { checklist: [...t.checklist, { id: e.payload.itemId, text: e.payload.text, done: false }] },
        e.ts,
      );
      return null;
    }
    case 'task.checklist.toggle': {
      const t = state.tasks[e.entity]!;
      if (!t.checklist.some((c) => c.id === e.payload.itemId)) return 'item not found';
      updTask(
        state,
        t.id,
        {
          checklist: t.checklist.map((c) => (c.id === e.payload.itemId ? { ...c, done: e.payload.done } : c)),
        },
        e.ts,
      );
      return null;
    }
    case 'task.checklist.remove': {
      const t = state.tasks[e.entity]!;
      updTask(state, t.id, { checklist: t.checklist.filter((c) => c.id !== e.payload.itemId) }, e.ts);
      return null;
    }
    case 'task.link.add': {
      const t = state.tasks[e.entity]!;
      if (t.links.some((l) => l.id === e.payload.id)) return 'duplicate link';
      updTask(
        state,
        t.id,
        { links: [...t.links, { id: e.payload.id, url: e.payload.url, title: e.payload.title }] },
        e.ts,
      );
      return null;
    }
    case 'task.link.remove': {
      const t = state.tasks[e.entity]!;
      updTask(state, t.id, { links: t.links.filter((l) => l.id !== e.payload.linkId) }, e.ts);
      return null;
    }
    case 'time.log': {
      const t = state.tasks[e.entity]!;
      updTask(state, t.id, { timeSpentMs: t.timeSpentMs + e.payload.ms }, e.ts);
      return null;
    }

    case 'sprint.create':
      if (state.sprints[e.entity]) return 'sprint exists';
      if (!state.projects[e.payload.projectId]) return 'project not found';
      state.sprints[e.entity] = {
        id: e.entity,
        ...e.payload,
        state: 'planned',
        closedAt: null,
        committed: 0,
      };
      return null;
    case 'sprint.start': {
      const s = state.sprints[e.entity];
      if (!s || s.state !== 'planned') return 'sprint not startable';
      const active = Object.values(state.sprints).find(
        (x) => x.projectId === s.projectId && x.state === 'active',
      );
      if (active) return 'another sprint is active';
      const committed = Object.values(state.tasks).filter((t) => t.sprintId === s.id && !t.deleted).length;
      state.sprints[e.entity] = { ...s, state: 'active', startAt: Math.min(s.startAt, e.ts), committed };
      return null;
    }
    case 'sprint.close': {
      const s = state.sprints[e.entity];
      if (!s || s.state !== 'active') return 'sprint not active';
      const to = e.payload.carryOverTo;
      if (to !== null) {
        const target = state.sprints[to];
        if (!target || target.state === 'closed' || target.id === s.id) return 'bad carry-over sprint';
      }
      for (const t of Object.values(state.tasks)) {
        if (t.sprintId === s.id && !t.deleted && statusCategory(state, t.status) !== 'done') {
          updTask(state, t.id, { sprintId: to }, e.ts);
        }
      }
      state.sprints[e.entity] = { ...s, state: 'closed', closedAt: e.ts };
      return null;
    }

    case 'rule.upsert':
      state.rules[e.entity] = { id: e.entity, ...e.payload };
      return null;
    case 'rule.delete':
      if (!state.rules[e.entity]) return 'rule not found';
      delete state.rules[e.entity];
      return null;
    case 'template.upsert':
      state.templates[e.entity] = { id: e.entity, ...e.payload };
      return null;
    case 'template.delete':
      if (!state.templates[e.entity]) return 'template not found';
      delete state.templates[e.entity];
      return null;
    case 'filter.upsert':
      state.savedFilters[e.entity] = { id: e.entity, ...e.payload };
      return null;
    case 'filter.delete':
      if (!state.savedFilters[e.entity]) return 'filter not found';
      delete state.savedFilters[e.entity];
      return null;

    case 'inbox.read': {
      const list = state.notifications[e.actor];
      if (!list) return null;
      const ids = new Set(e.payload.ids);
      state.notifications[e.actor] = list.map((n) => (ids.has(n.id) && !n.read ? { ...n, read: true } : n));
      return null;
    }
  }
}

/** Застосувати одну подію (мутує state). Невалідні події фіксуються в state.rejected. */
export function applyEvent(state: State, e: AnyEvent): ApplyResult {
  const key = eventKey(e);
  state.eventCount++;
  if (key > state.lastKey) state.lastKey = key;
  const before = state.tasks[e.entity]?.status;
  const reason = authorize(state, e) ?? mutate(state, e);
  if (reason) {
    state.rejected.push({ eventId: e.id, type: e.type, actor: e.actor, reason });
    if (state.rejected.length > MAX_REJECTED) state.rejected.splice(0, state.rejected.length - MAX_REJECTED);
    return { ok: false, reason };
  }
  if (
    e.type === 'task.create' ||
    e.type === 'task.move' ||
    e.type === 'task.assign' ||
    e.type === 'task.approve'
  ) {
    applyRules(state, e, before);
  }
  return { ok: true };
}

/** Повний replay відсортованих подій. Порядок отримання не впливає на результат. */
export function replay(events: AnyEvent[], from: State = emptyState()): State {
  const sorted = [...events].sort(compareEvents);
  for (const e of sorted) applyEvent(from, e);
  return from;
}
