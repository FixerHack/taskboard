// Правила автоматизації (як Butler / Asana Rules).
// Виконуються всередині replay як детермінований наслідок події-тригера,
// не створюють нових подій і не запускають інші правила (немає каскадів і дублікатів).
import { statusCategory } from './defaults';
import type { AnyEvent } from './events';
import { notify, setStatus } from './mutations';
import { managerIds } from './permissions';
import type { Rule, RuleCondition, State, Task } from './types';

function matchesTrigger(rule: Rule, e: AnyEvent, before: string | undefined, task: Task): boolean {
  const tr = rule.trigger;
  switch (tr.type) {
    case 'task.created':
      return e.type === 'task.create';
    case 'task.assigned':
      return e.type === 'task.assign' && task.assigneeId !== null;
    case 'task.moved':
      if (e.type !== 'task.move' && e.type !== 'task.approve') return false;
      if (before === task.status) return false;
      return tr.toStatus === null || tr.toStatus === task.status;
  }
}

function matchesCondition(c: RuleCondition, t: Task): boolean {
  let actual: unknown;
  switch (c.field) {
    case 'priority':
      actual = t.priority;
      break;
    case 'projectId':
      actual = t.projectId;
      break;
    case 'assigneeId':
      actual = t.assigneeId;
      break;
    case 'label':
      return c.op === 'neq' ? !t.labels.includes(String(c.value)) : t.labels.includes(String(c.value));
  }
  if (c.op === 'neq') return actual !== c.value;
  return actual === c.value;
}

export function applyRules(state: State, e: AnyEvent, before: string | undefined): void {
  const rules = Object.values(state.rules).filter((r) => r.enabled);
  if (rules.length === 0) return;
  // Сортуємо за id для детермінованого порядку
  rules.sort((a, b) => (a.id < b.id ? -1 : 1));
  for (const rule of rules) {
    const task = state.tasks[e.entity];
    if (!task || task.deleted) return;
    if (!matchesTrigger(rule, e, before, task)) continue;
    if (!rule.conditions.every((c) => matchesCondition(c, task))) continue;
    for (const a of rule.actions) {
      const t = state.tasks[e.entity]!;
      const ruleEv = { id: `${e.id}~${rule.id}`, ts: e.ts, actor: 'rule' };
      switch (a.type) {
        case 'setAssignee': {
          const ok =
            a.userId === null ||
            (state.team?.members[a.userId]?.active && state.team.members[a.userId]!.role !== 'viewer');
          if (ok && t.assigneeId !== a.userId) {
            state.tasks[t.id] = { ...t, assigneeId: a.userId, updatedAt: e.ts };
            if (a.userId) notify(state, ruleEv, a.userId, 'assigned', t.id, t.title);
          }
          break;
        }
        case 'addLabel':
          if (!t.labels.includes(a.label))
            state.tasks[t.id] = { ...t, labels: [...t.labels, a.label], updatedAt: e.ts };
          break;
        case 'removeLabel':
          if (t.labels.includes(a.label))
            state.tasks[t.id] = { ...t, labels: t.labels.filter((l) => l !== a.label), updatedAt: e.ts };
          break;
        case 'setPriority':
          state.tasks[t.id] = { ...t, priority: a.priority, updatedAt: e.ts };
          break;
        case 'moveTo':
          if (statusCategory(state, a.status) && t.status !== a.status)
            setStatus(state, t, a.status, t.order, ruleEv);
          break;
        case 'notify': {
          const targets =
            a.target === 'assignee'
              ? [t.assigneeId]
              : a.target === 'author'
                ? [t.authorId]
                : managerIds(state);
          for (const target of targets) notify(state, ruleEv, target, 'rule', t.id, rule.name);
          break;
        }
      }
    }
  }
}
