// Генератор демо-даних: детермінований (seed), використовується в UI, бенчмарку та тестах.
import type { AnyEvent, EventType, PayloadMap } from './events';
import { keyBetween } from './fractional-index';
import { MEMBER_COLORS } from './defaults';

export interface DemoOptions {
  tasks?: number;
  days?: number;
  now?: number;
  seed?: number;
  leadId?: string;
}

const NAMES: [string, string][] = [
  ['olena', 'Олена'],
  ['yaroslav', 'Ярослав'],
  ['iryna', 'Ірина'],
  ['taras', 'Тарас'],
  ['marta', 'Марта'],
];

const TITLES = [
  'Налаштувати CI',
  'Сторінка входу',
  'Виправити баг у фільтрах',
  'Оновити залежності',
  'Дизайн дашборду',
  'API для звітів',
  'Тести для синхронізації',
  'Оптимізувати рендер списку',
  'Документація для API',
  'Міграція бази',
  'Експорт у CSV',
  'Темна тема',
  'Онбординг нових користувачів',
  'Сповіщення про дедлайни',
  'Рефакторинг стору',
];
const LABELS = ['frontend', 'backend', 'bug', 'design', 'docs', 'infra'];

export function generateDemo(opts: DemoOptions = {}): AnyEvent[] {
  const N = opts.tasks ?? 200;
  const D = opts.days ?? 60;
  const now = opts.now ?? Date.now();
  const lead = opts.leadId ?? 'lead';
  let s = opts.seed ?? 42;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
  const pick = <T>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)]!;
  const DAY = 86_400_000;
  const start = now - D * DAY;
  const events: AnyEvent[] = [];
  let n = 0;
  const push = <T extends EventType>(
    type: T,
    actor: string,
    entity: string,
    payload: PayloadMap[T],
    ts: number,
  ) => {
    n++;
    const id =
      ts.toString(36).padStart(9, '0').toUpperCase() + 'D' + n.toString(36).padStart(6, '0').toUpperCase();
    events.push({ id, ts: Math.round(ts), actor, type, entity, payload, v: 1 } as AnyEvent);
  };

  push(
    'team.create',
    lead,
    'team',
    { name: 'Демо-команда', leadName: 'Лідер', color: MEMBER_COLORS[0]! },
    start,
  );
  const caps = [40, 40, 30, 40, 20];
  NAMES.forEach(([id, name], i) =>
    push(
      'team.member.add',
      lead,
      'team',
      {
        userId: id,
        name,
        role: i === 0 ? 'lead' : 'member',
        capacityHoursPerWeek: caps[i]!,
        color: MEMBER_COLORS[i + 1]!,
      },
      start + 1 + i,
    ),
  );
  push('project.create', lead, 'web', { name: 'Вебзастосунок', color: '#6366f1' }, start + 10);
  push('project.create', lead, 'api', { name: 'API', color: '#0ea5e9' }, start + 11);
  // Спринти по 2 тижні
  const sprintIds: string[] = [];
  for (let i = 0; i * 14 < D; i++) {
    const id = `sprint-${i + 1}`;
    sprintIds.push(id);
    push(
      'sprint.create',
      lead,
      id,
      {
        projectId: 'web',
        name: `Спринт ${i + 1}`,
        startAt: start + i * 14 * DAY,
        endAt: start + (i + 1) * 14 * DAY,
      },
      start + 20 + i,
    );
  }

  // Нерівномірний розподіл: перші двоє отримують більше задач
  const weights = [0.32, 0.26, 0.16, 0.16, 0.1];
  const pickAssignee = () => {
    let r = rnd();
    for (let i = 0; i < weights.length; i++) {
      if ((r -= weights[i]!) <= 0) return NAMES[i]![0];
    }
    return NAMES[0]![0];
  };

  let order: string | null = null;
  const pending: { at: number; fn: () => void }[] = [];
  for (let i = 0; i < N; i++) {
    const created = start + DAY + rnd() * 0.92 * (D - 1) * DAY;
    const id = `task-${i + 1}`;
    order = keyBetween(order, null);
    const project = rnd() < 0.65 ? 'web' : 'api';
    const sprintIdx = Math.floor((created - start) / (14 * DAY));
    const assignee = rnd() < 0.85 ? pickAssignee() : null;
    const est = { unit: 'h' as const, value: pick([1, 2, 3, 4, 6, 8, 12, 16]) };
    const due = rnd() < 0.7 ? created + (2 + rnd() * 12) * DAY : null;
    push(
      'task.create',
      lead,
      id,
      {
        projectId: project,
        title: `${pick(TITLES)} #${i + 1}`,
        status: rnd() < 0.2 ? 'backlog' : 'todo',
        order,
        assigneeId: assignee,
        priority: pick([0, 1, 2, 2, 2, 3] as const),
        labels: rnd() < 0.7 ? [pick(LABELS)] : [],
        estimate: est,
        dueAt: due === null ? null : Math.round(due),
        sprintId: project === 'web' ? (sprintIds[sprintIdx] ?? null) : null,
        checklist: rnd() < 0.3 ? ['Підготувати', 'Реалізувати', 'Перевірити'] : [],
      },
      created,
    );
    if (!assignee) continue;
    // Життєвий цикл: старт → (review) → done
    const startAt = created + rnd() * 4 * DAY;
    if (startAt > now) continue;
    pending.push({
      at: startAt,
      fn: () => push('task.move', assignee, id, { status: 'in_progress', order: order! }, startAt),
    });
    const work = (0.5 + rnd() * 1.5) * est.value * 0.35 * DAY;
    const reviewAt = startAt + work;
    if (reviewAt > now) continue;
    pending.push({
      at: reviewAt,
      fn: () => push('task.move', assignee, id, { status: 'review', order: order! }, reviewAt),
    });
    pending.push({
      at: reviewAt,
      fn: () =>
        push(
          'time.log',
          assignee,
          id,
          { ms: Math.round(est.value * (0.6 + rnd() * 0.9) * 3600_000) },
          reviewAt + 1,
        ),
    });
    if (rnd() < 0.3)
      pending.push({
        at: reviewAt,
        fn: () =>
          push(
            'task.comment',
            lead,
            id,
            { commentId: `c-${id}`, text: `@${assignee} подивись коментарі в рев'ю` },
            reviewAt + 2,
          ),
      });
    const doneAt = reviewAt + rnd() * 2 * DAY;
    if (doneAt > now || rnd() < 0.08) continue;
    pending.push({
      at: doneAt,
      fn: () => push('task.move', assignee, id, { status: 'done', order: order! }, doneAt),
    });
  }
  pending.sort((a, b) => a.at - b.at).forEach((p) => p.fn());
  // Старт/закриття спринтів
  sprintIds.forEach((sid, i) => {
    const sStart = start + i * 14 * DAY + 60_000;
    const sEnd = start + (i + 1) * 14 * DAY;
    push('sprint.start', lead, sid, {}, sStart);
    if (sEnd < now) push('sprint.close', lead, sid, { carryOverTo: sprintIds[i + 1] ?? null }, sEnd);
  });
  events.sort((a, b) => a.ts - b.ts || (a.id < b.id ? -1 : 1));
  return events;
}
