import { describe, expect, it } from 'vitest';
import {
  activityHeatmap,
  burn,
  cycleTimes,
  dailyHistory,
  gini,
  onTime,
  percentile,
  personal,
  stateAt,
  statusSummary,
  throughput,
  timeReport,
  velocity,
  workload,
} from '../src/analytics/metrics';
import { replay } from '../src/domain/reducer';
import { generateDemo } from '../src/domain/demo';
import { baseTeam, ev, DAY, T0 } from './helpers';
import type { AnyEvent } from '../src/domain/events';

// Фікстура: T0 = понеділок 5.01.2026 09:00 UTC
function fixture(): AnyEvent[] {
  const t = (id: string, extra: Record<string, unknown>, ts: number) =>
    ev('task.create', 'lead', id, { projectId: 'p1', title: id, status: 'todo', order: 'V', ...extra }, ts);
  return [
    ...baseTeam(T0 - DAY), // ann cap 40, bob cap 20
    t('a', { assigneeId: 'ann', estimate: { unit: 'h', value: 10 }, dueAt: T0 + 2 * DAY }, T0),
    t('b', { assigneeId: 'ann', estimate: { unit: 'h', value: 30 }, dueAt: T0 + 3 * DAY }, T0 + 1),
    t('c', { assigneeId: 'bob', estimate: { unit: 'h', value: 30 }, dueAt: T0 + 1 * DAY }, T0 + 2),
    t('d', { estimate: { unit: 'pt', value: 2 } }, T0 + 3), // 8 год, без виконавця
    ev('task.move', 'ann', 'a', { status: 'in_progress', order: 'V' }, T0 + DAY),
    ev('task.move', 'ann', 'a', { status: 'done', order: 'V' }, T0 + 2 * DAY), // вчасно, cycle 1 день, lead 2 дні
    ev('task.move', 'bob', 'c', { status: 'in_progress', order: 'V' }, T0 + DAY),
    ev('task.move', 'bob', 'c', { status: 'done', order: 'V' }, T0 + 4 * DAY), // запізнення 3 дні, cycle 3 дні
    ev('time.log', 'ann', 'b', { ms: 2 * 3600_000 }, T0 + 2 * DAY + 5),
  ];
}
const NOW = T0 + 5 * DAY;

describe('analytics', () => {
  it('status summary', () => {
    const s = replay(fixture());
    const r = statusSummary(s, {}, NOW, null);
    expect(r.total).toBe(4);
    expect(r.byCategory.done.count).toBe(2);
    expect(r.byCategory.todo.count).toBe(2);
    expect(r.byCategory.todo.hours).toBe(38);
    expect(r.overdue).toBe(1); // b: дедлайн T0+3д
    expect(r.doneInPeriod).toBe(2);
  });

  it('workload, share and utilization', () => {
    const s = replay(fixture());
    const w = workload(s, {}, NOW, null);
    const ann = w.members.find((m) => m.userId === 'ann')!;
    const bob = w.members.find((m) => m.userId === 'bob')!;
    expect(ann.openHours).toBe(30);
    expect(ann.utilization).toBe(75);
    expect(ann.shareOfTeam).toBe(100);
    expect(bob.openHours).toBe(0);
    expect(bob.doneHours).toBe(30);
    expect(w.unassignedHours).toBe(8);
    expect(w.free.map((f) => f.userId)).toContain('bob');
  });

  it('flags overloaded members', () => {
    const s = replay([
      ...fixture(),
      ev(
        'task.create',
        'lead',
        'e',
        {
          projectId: 'p1',
          title: 'e',
          status: 'todo',
          order: 'W',
          assigneeId: 'bob',
          estimate: { unit: 'h', value: 26 },
        },
        T0 + 4 * DAY + 10,
      ),
    ]);
    const w = workload(s, {}, NOW, null);
    expect(w.overloaded[0]).toMatchObject({ userId: 'bob', utilization: 130 });
  });

  it('gini', () => {
    expect(gini([1, 1, 1, 1])).toBe(0);
    expect(gini([0, 0, 0, 4])).toBeCloseTo(0.75);
    expect(gini([])).toBe(0);
  });

  it('percentile', () => {
    expect(percentile([1, 2, 3, 4, 5], 0.5)).toBe(3);
    expect(percentile([1, 2, 3, 4], 0.5)).toBe(2.5);
    expect(percentile([], 0.5)).toBe(0);
  });

  it('cycle and lead time', () => {
    const s = replay(fixture());
    const c = cycleTimes(s, {}, 0, NOW);
    expect(c.cycleDays).toEqual([1, 3]);
    expect(c.cycleMedian).toBe(2);
    expect(c.leadDays.map((x) => Math.round(x * 1000) / 1000)).toEqual([2, 4]);
    expect(c.histogram.find((h) => h.from === 1)!.count).toBe(1);
    expect(c.histogram.find((h) => h.from === 3)!.count).toBe(1);
  });

  it('on-time rate', () => {
    const s = replay(fixture());
    const o = onTime(s, {}, 0, NOW);
    expect(o.withDue).toBe(2);
    expect(o.onTime).toBe(1);
    expect(o.pct).toBe(50);
    expect(o.avgLateDays).toBeCloseTo(3, 3);
    expect(o.overdue.map((x) => x.id)).toEqual(['b']);
  });

  it('daily history, burndown and CFD invariants', () => {
    const events = fixture();
    const h = dailyHistory(events, {}, T0, NOW);
    expect(h).toHaveLength(6);
    // кожного дня сума категорій = кількість задач
    for (const p of h) expect(Object.values(p.counts).reduce((a, b) => a + b, 0)).toBe(4);
    expect(h[0]!.counts.done).toBe(0);
    expect(h[2]!.counts.done).toBe(1);
    expect(h[5]!.counts.done).toBe(2);
    const b = burn(h, 'count');
    expect(b[0]!.remaining).toBe(4);
    expect(b[5]!.remaining).toBe(2);
    expect(b[0]!.ideal).toBe(4);
    expect(b[5]!.ideal).toBe(0);
    expect(b[5]!.scope).toBe(4);
  });

  it('throughput per week', () => {
    const s = replay(fixture());
    const tp = throughput(s, {}, T0 - 7 * DAY, NOW);
    expect(tp).toHaveLength(2);
    expect(tp[0]!.count).toBe(0);
    expect(tp[1]!.count).toBe(2);
    expect(tp[1]!.hours).toBe(40);
    expect(tp[1]!.avg).toBe(1);
  });

  it('velocity per sprint', () => {
    const s = replay([
      ...baseTeam(T0 - DAY),
      ev(
        'sprint.create',
        'lead',
        's1',
        { projectId: 'p1', name: 'S1', startAt: T0, endAt: T0 + 7 * DAY },
        T0,
      ),
      ev(
        'task.create',
        'lead',
        'x',
        {
          projectId: 'p1',
          title: 'x',
          status: 'todo',
          order: 'V',
          sprintId: 's1',
          estimate: { unit: 'h', value: 5 },
        },
        T0 + 1,
      ),
      ev(
        'task.create',
        'lead',
        'y',
        {
          projectId: 'p1',
          title: 'y',
          status: 'todo',
          order: 'W',
          sprintId: 's1',
          estimate: { unit: 'h', value: 3 },
        },
        T0 + 2,
      ),
      ev('sprint.start', 'lead', 's1', {}, T0 + 3),
      ev('task.move', 'lead', 'x', { status: 'done', order: 'V' }, T0 + DAY),
      ev('sprint.close', 'lead', 's1', { carryOverTo: null }, T0 + 7 * DAY),
    ]);
    expect(velocity(s, null)).toEqual([
      { sprintId: 's1', name: 'S1', committed: 2, completedCount: 1, completedHours: 5 },
    ]);
  });

  it('heatmap, personal and time report', () => {
    const events = fixture();
    const s = replay(events);
    const hm = activityHeatmap(s, events, T0, NOW);
    const ann = hm.rows.find((r) => r.userId === 'ann')!;
    expect(ann.counts.reduce((a, b) => a + b, 0)).toBe(3);
    const p = personal(s, 'ann', NOW);
    expect(p.closedThisWeek).toBe(1);
    expect(p.openHours).toBe(30);
    expect(p.timeLoggedMs).toBe(2 * 3600_000);
    expect(timeReport(s, events, 0, NOW)).toEqual([{ userId: 'ann', ms: 2 * 3600_000 }]);
  });

  it('state as of a past date', () => {
    const events = fixture();
    const past = stateAt(events, T0 + DAY + 10);
    expect(past.tasks.a?.status).toBe('in_progress');
    expect(statusSummary(past, {}, T0 + DAY + 10, null).byCategory.done.count).toBe(0);
  });

  it('demo data produces sane numbers', () => {
    const now = Date.UTC(2026, 5, 1);
    const events = generateDemo({ now, days: 60, tasks: 150 });
    const s = replay(events);
    expect(s.rejected).toEqual([]);
    const sum = statusSummary(s, {}, now, null);
    expect(sum.byCategory.done.count).toBeGreaterThan(20);
    const w = workload(s, {}, now, null);
    expect(w.members.length).toBe(6);
    const h = dailyHistory(events, {}, now - 60 * DAY, now);
    expect(h.length).toBe(61);
  });
});
