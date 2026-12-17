// Аналітика: чисті функції без DOM. Усе рахується з журналу подій/стану,
// тому будь-яку метрику можна переглянути «на дату» (asOf).
import { emptyState, estimateHours, statusCategory } from '../domain/defaults';
import { compareEvents, type AnyEvent } from '../domain/events';
import { applyEvent } from '../domain/reducer';
import type { State, StatusCategory, Task } from '../domain/types';

export const DAY = 86_400_000;
export const CATEGORIES: StatusCategory[] = ['proposed', 'backlog', 'todo', 'doing', 'review', 'done'];

export interface Filter {
  projectId?: string | null;
  sprintId?: string | null;
  userId?: string | null;
}

export function matches(t: Task, f: Filter): boolean {
  if (t.deleted) return false;
  if (f.projectId && t.projectId !== f.projectId) return false;
  if (f.sprintId && t.sprintId !== f.sprintId) return false;
  if (f.userId && t.assigneeId !== f.userId) return false;
  return true;
}

export function dayStart(ts: number, tzOffsetMin = 0): number {
  const local = ts - tzOffsetMin * 60_000;
  return local - (((local % DAY) + DAY) % DAY) + tzOffsetMin * 60_000;
}

export function weekStartOf(ts: number, tzOffsetMin = 0): number {
  const d = dayStart(ts, tzOffsetMin);
  const dow = new Date(d - tzOffsetMin * 60_000).getUTCDay(); // 0 = неділя
  return d - ((dow + 6) % 7) * DAY;
}

export function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (idx - lo);
}

/** Стан на дату: replay подій до asOf включно. */
export function stateAt(events: readonly AnyEvent[], asOf: number): State {
  const s = emptyState();
  const sorted = [...events].sort(compareEvents);
  for (const e of sorted) {
    if (e.ts > asOf) break;
    applyEvent(s, e);
  }
  return s;
}

// 1. Зроблено / не зроблено ------------------------------------------------
export interface StatusSummary {
  byCategory: Record<StatusCategory, { count: number; hours: number }>;
  overdue: number;
  total: number;
  doneInPeriod: number;
  createdInPeriod: number;
}

export function statusSummary(s: State, f: Filter, now: number, periodDays: number | null): StatusSummary {
  const byCategory = Object.fromEntries(
    CATEGORIES.map((c) => [c, { count: 0, hours: 0 }]),
  ) as StatusSummary['byCategory'];
  let overdue = 0;
  let total = 0;
  let doneInPeriod = 0;
  let createdInPeriod = 0;
  const from = periodDays === null ? -Infinity : now - periodDays * DAY;
  for (const t of Object.values(s.tasks)) {
    if (!matches(t, f)) continue;
    const cat = statusCategory(s, t.status) ?? 'todo';
    total++;
    byCategory[cat].count++;
    byCategory[cat].hours += estimateHours(s, t);
    if (cat !== 'done' && t.dueAt !== null && t.dueAt < now) overdue++;
    if (t.doneAt !== null && t.doneAt >= from && t.doneAt <= now) doneInPeriod++;
    if (t.createdAt >= from && t.createdAt <= now) createdInPeriod++;
  }
  return { byCategory, overdue, total, doneInPeriod, createdInPeriod };
}

// 2–3. Навантаження і баланс ------------------------------------------------
export interface MemberLoad {
  userId: string;
  name: string;
  color: string;
  capacity: number;
  byCategory: Record<'todo' | 'doing' | 'review' | 'backlog', { count: number; hours: number }>;
  openCount: number;
  openHours: number;
  /** % від загального відкритого обсягу команди */
  shareOfTeam: number;
  /** % від тижневої ємності */
  utilization: number;
  doneCount: number;
  doneHours: number;
}

export interface WorkloadReport {
  members: MemberLoad[];
  teamOpenHours: number;
  unassignedHours: number;
  unassignedCount: number;
  gini: number;
  cv: number;
  overloaded: { userId: string; name: string; utilization: number }[];
  free: { userId: string; name: string; freeHours: number; utilization: number }[];
}

/** Коефіцієнт Джині (0 — рівномірно, 1 — усе на одному). */
export function gini(values: number[]): number {
  const v = values.filter((x) => x >= 0).sort((a, b) => a - b);
  const n = v.length;
  const sum = v.reduce((a, b) => a + b, 0);
  if (n === 0 || sum === 0) return 0;
  let cum = 0;
  for (let i = 0; i < n; i++) cum += (i + 1) * v[i]!;
  return (2 * cum) / (n * sum) - (n + 1) / n;
}

export function workload(s: State, f: Filter, now: number, periodDays: number | null): WorkloadReport {
  const from = periodDays === null ? -Infinity : now - periodDays * DAY;
  const members = Object.values(s.team?.members ?? {}).filter((m) => m.active && m.role !== 'viewer');
  const loads = new Map<string, MemberLoad>();
  for (const m of members) {
    loads.set(m.userId, {
      userId: m.userId,
      name: m.name,
      color: m.color,
      capacity: m.capacityHoursPerWeek,
      byCategory: {
        backlog: { count: 0, hours: 0 },
        todo: { count: 0, hours: 0 },
        doing: { count: 0, hours: 0 },
        review: { count: 0, hours: 0 },
      },
      openCount: 0,
      openHours: 0,
      shareOfTeam: 0,
      utilization: 0,
      doneCount: 0,
      doneHours: 0,
    });
  }
  let unassignedHours = 0;
  let unassignedCount = 0;
  for (const t of Object.values(s.tasks)) {
    if (!matches(t, { ...f, userId: null })) continue;
    const cat = statusCategory(s, t.status) ?? 'todo';
    if (cat === 'proposed') continue;
    const h = estimateHours(s, t);
    if (cat === 'done') {
      const l = t.assigneeId ? loads.get(t.assigneeId) : undefined;
      if (l && t.doneAt !== null && t.doneAt >= from && t.doneAt <= now) {
        l.doneCount++;
        l.doneHours += h;
      }
      continue;
    }
    const l = t.assigneeId ? loads.get(t.assigneeId) : undefined;
    if (!l) {
      unassignedHours += h;
      unassignedCount++;
      continue;
    }
    l.byCategory[cat].count++;
    l.byCategory[cat].hours += h;
    l.openCount++;
    l.openHours += h;
  }
  const list = [...loads.values()];
  const teamOpenHours = list.reduce((a, l) => a + l.openHours, 0);
  for (const l of list) {
    l.shareOfTeam = teamOpenHours ? (l.openHours / teamOpenHours) * 100 : 0;
    l.utilization = l.capacity ? (l.openHours / l.capacity) * 100 : l.openHours > 0 ? Infinity : 0;
  }
  // Нерівномірність рахуємо за завантаженням відносно ємності
  const utils = list.filter((l) => l.capacity > 0).map((l) => l.openHours / l.capacity);
  const mean = utils.reduce((a, b) => a + b, 0) / (utils.length || 1);
  const sd = Math.sqrt(utils.reduce((a, b) => a + (b - mean) ** 2, 0) / (utils.length || 1));
  const overloaded = list.filter((l) => l.utilization > 100).sort((a, b) => b.utilization - a.utilization);
  const free = list
    .filter((l) => l.capacity > 0 && l.utilization < 60)
    .sort((a, b) => a.utilization - b.utilization);
  return {
    members: list.sort((a, b) => b.openHours - a.openHours),
    teamOpenHours,
    unassignedHours,
    unassignedCount,
    gini: gini(utils),
    cv: mean ? sd / mean : 0,
    overloaded: overloaded.map((l) => ({ userId: l.userId, name: l.name, utilization: l.utilization })),
    free: free.map((l) => ({
      userId: l.userId,
      name: l.name,
      freeHours: Math.max(0, l.capacity - l.openHours),
      utilization: l.utilization,
    })),
  };
}

// 4, 7. Історія по днях: burndown/burnup і CFD ---------------------------------
export interface DayPoint {
  day: number;
  counts: Record<StatusCategory, number>;
  hours: Record<StatusCategory, number>;
}

/**
 * Один прохід replay з вибіркою стану в кінці кожного дня.
 * Повертає точки від `from` до `to` (включно).
 */
export function dailyHistory(
  events: readonly AnyEvent[],
  f: Filter,
  from: number,
  to: number,
  tz = 0,
): DayPoint[] {
  const s = emptyState();
  const sorted = [...events].sort(compareEvents);
  const out: DayPoint[] = [];
  let i = 0;
  const first = dayStart(from, tz);
  const last = dayStart(to, tz);
  for (let d = first; d <= last; d += DAY) {
    const end = Math.min(d + DAY - 1, to);
    while (i < sorted.length && sorted[i]!.ts <= end) applyEvent(s, sorted[i++]!);
    const counts = Object.fromEntries(CATEGORIES.map((c) => [c, 0])) as Record<StatusCategory, number>;
    const hours = Object.fromEntries(CATEGORIES.map((c) => [c, 0])) as Record<StatusCategory, number>;
    for (const t of Object.values(s.tasks)) {
      if (!matches(t, f)) continue;
      const c = statusCategory(s, t.status) ?? 'todo';
      counts[c]++;
      hours[c] += estimateHours(s, t);
    }
    out.push({ day: d, counts, hours });
  }
  return out;
}

export interface BurnPoint {
  day: number;
  remaining: number;
  done: number;
  scope: number;
  ideal: number | null;
}

/** Burndown/burnup з денної історії. unit: кількість задач або години. */
export function burn(
  history: DayPoint[],
  unit: 'count' | 'hours',
  range?: { start: number; end: number },
): BurnPoint[] {
  const val = (p: DayPoint, c: StatusCategory) => (unit === 'count' ? p.counts[c] : p.hours[c]);
  const pts = history.map((p) => {
    const done = val(p, 'done');
    const scope = CATEGORIES.filter((c) => c !== 'proposed').reduce((a, c) => a + val(p, c), 0);
    return { day: p.day, remaining: scope - done, done, scope, ideal: null as number | null };
  });
  if (pts.length) {
    const start = range?.start ?? pts[0]!.day;
    const end = range?.end ?? pts[pts.length - 1]!.day;
    const startPt = pts.find((p) => p.day + DAY > start) ?? pts[0]!;
    const initial = startPt.remaining;
    for (const p of pts) {
      if (p.day < startPt.day || p.day > end) continue;
      const k = end === startPt.day ? 1 : (p.day - startPt.day) / (end - startPt.day);
      p.ideal = Math.max(0, initial * (1 - k));
    }
  }
  return pts;
}

// 5. Throughput -------------------------------------------------------------
export interface WeekBar {
  week: number;
  count: number;
  hours: number;
  avg: number;
}

export function throughput(s: State, f: Filter, from: number, to: number, tz = 0): WeekBar[] {
  const weeks: WeekBar[] = [];
  for (let w = weekStartOf(from, tz); w <= to; w += 7 * DAY)
    weeks.push({ week: w, count: 0, hours: 0, avg: 0 });
  for (const t of Object.values(s.tasks)) {
    if (!matches(t, f) || t.doneAt === null || t.doneAt < from || t.doneAt > to) continue;
    if (statusCategory(s, t.status) !== 'done') continue;
    const idx = Math.floor((weekStartOf(t.doneAt, tz) - weeks[0]!.week) / (7 * DAY));
    const b = weeks[idx];
    if (b) {
      b.count++;
      b.hours += estimateHours(s, t);
    }
  }
  // Ковзне середнє за 4 тижні
  weeks.forEach((w, i) => {
    const win = weeks.slice(Math.max(0, i - 3), i + 1);
    w.avg = win.reduce((a, x) => a + x.count, 0) / win.length;
  });
  return weeks;
}

// 6. Velocity ---------------------------------------------------------------
export interface VelocityBar {
  sprintId: string;
  name: string;
  committed: number;
  completedCount: number;
  completedHours: number;
}

export function velocity(s: State, projectId: string | null): VelocityBar[] {
  return Object.values(s.sprints)
    .filter((sp) => (!projectId || sp.projectId === projectId) && sp.state !== 'planned')
    .sort((a, b) => a.startAt - b.startAt)
    .map((sp) => {
      const end = sp.closedAt ?? sp.endAt;
      const done = Object.values(s.tasks).filter(
        (t) =>
          !t.deleted &&
          t.sprintId === sp.id &&
          t.doneAt !== null &&
          t.doneAt <= end &&
          statusCategory(s, t.status) === 'done',
      );
      return {
        sprintId: sp.id,
        name: sp.name,
        committed: sp.committed,
        completedCount: done.length,
        completedHours: done.reduce((a, t) => a + estimateHours(s, t), 0),
      };
    });
}

// 8. Cycle / lead time ------------------------------------------------------
export interface TimeStats {
  cycleDays: number[];
  leadDays: number[];
  cycleMedian: number;
  cycleP85: number;
  leadMedian: number;
  leadP85: number;
  histogram: { from: number; to: number; count: number }[];
}

export function cycleTimes(s: State, f: Filter, from: number, to: number): TimeStats {
  const cycle: number[] = [];
  const lead: number[] = [];
  for (const t of Object.values(s.tasks)) {
    if (!matches(t, f) || t.doneAt === null || t.doneAt < from || t.doneAt > to) continue;
    if (statusCategory(s, t.status) !== 'done') continue;
    lead.push((t.doneAt - t.createdAt) / DAY);
    if (t.startedAt !== null) cycle.push((t.doneAt - t.startedAt) / DAY);
  }
  cycle.sort((a, b) => a - b);
  lead.sort((a, b) => a - b);
  const edges = [0, 1, 2, 3, 5, 8, 13, 21, Infinity];
  const histogram = edges.slice(0, -1).map((e, i) => ({ from: e, to: edges[i + 1]!, count: 0 }));
  for (const c of cycle) {
    const b = histogram.find((h) => c >= h.from && c < h.to);
    if (b) b.count++;
  }
  return {
    cycleDays: cycle,
    leadDays: lead,
    cycleMedian: percentile(cycle, 0.5),
    cycleP85: percentile(cycle, 0.85),
    leadMedian: percentile(lead, 0.5),
    leadP85: percentile(lead, 0.85),
    histogram,
  };
}

// 9. Вчасність --------------------------------------------------------------
export interface OnTime {
  withDue: number;
  onTime: number;
  late: number;
  pct: number;
  avgLateDays: number;
  overdue: { id: string; title: string; dueAt: number; assigneeId: string | null; daysLate: number }[];
}

export function onTime(s: State, f: Filter, from: number, to: number): OnTime {
  let withDue = 0;
  let ok = 0;
  let lateSum = 0;
  let late = 0;
  const overdue: OnTime['overdue'] = [];
  for (const t of Object.values(s.tasks)) {
    if (!matches(t, f) || t.dueAt === null) continue;
    const done = statusCategory(s, t.status) === 'done' && t.doneAt !== null;
    if (done && t.doneAt! >= from && t.doneAt! <= to) {
      withDue++;
      if (t.doneAt! <= t.dueAt) ok++;
      else {
        late++;
        lateSum += (t.doneAt! - t.dueAt) / DAY;
      }
    } else if (!done && t.dueAt < to && statusCategory(s, t.status) !== 'proposed') {
      overdue.push({
        id: t.id,
        title: t.title,
        dueAt: t.dueAt,
        assigneeId: t.assigneeId,
        daysLate: (to - t.dueAt) / DAY,
      });
    }
  }
  overdue.sort((a, b) => b.daysLate - a.daysLate);
  return {
    withDue,
    onTime: ok,
    late,
    pct: withDue ? (ok / withDue) * 100 : 0,
    avgLateDays: late ? lateSum / late : 0,
    overdue,
  };
}

// 10. Heatmap активності ------------------------------------------------------
export interface Heatmap {
  days: number[];
  rows: { userId: string; counts: number[] }[];
  max: number;
}

export function activityHeatmap(
  s: State,
  events: readonly AnyEvent[],
  from: number,
  to: number,
  tz = 0,
): Heatmap {
  const first = dayStart(from, tz);
  const n = Math.max(1, Math.round((dayStart(to, tz) - first) / DAY) + 1);
  const days = Array.from({ length: n }, (_, i) => first + i * DAY);
  const rejected = new Set(s.rejected.map((r) => r.eventId));
  const rows = new Map<string, number[]>();
  for (const m of Object.values(s.team?.members ?? {})) if (m.active) rows.set(m.userId, Array(n).fill(0));
  let max = 0;
  for (const e of events) {
    if (e.ts < first || e.ts > to || rejected.has(e.id) || e.type === 'inbox.read') continue;
    const row = rows.get(e.actor);
    if (!row) continue;
    const i = Math.floor((e.ts - first) / DAY);
    if (i >= 0 && i < n) {
      row[i]!++;
      if (row[i]! > max) max = row[i]!;
    }
  }
  return { days, rows: [...rows].map(([userId, counts]) => ({ userId, counts })), max };
}

// 12. Особиста статистика ----------------------------------------------------
export interface Personal {
  closedThisWeek: number;
  closedLastWeek: number;
  cycleMedian: number;
  openHours: number;
  capacity: number;
  utilization: number;
  timeLoggedMs: number;
}

export function personal(s: State, userId: string, now: number, tz = 0): Personal {
  const w = weekStartOf(now, tz);
  let closedThisWeek = 0;
  let closedLastWeek = 0;
  let openHours = 0;
  let timeLoggedMs = 0;
  const cycles: number[] = [];
  for (const t of Object.values(s.tasks)) {
    if (t.deleted || t.assigneeId !== userId) continue;
    const cat = statusCategory(s, t.status);
    timeLoggedMs += t.timeSpentMs;
    if (cat === 'done' && t.doneAt !== null) {
      if (t.doneAt >= w && t.doneAt <= now) closedThisWeek++;
      else if (t.doneAt >= w - 7 * DAY && t.doneAt < w) closedLastWeek++;
      if (t.startedAt !== null && t.doneAt >= now - 30 * DAY) cycles.push((t.doneAt - t.startedAt) / DAY);
    } else if (cat !== 'proposed') openHours += estimateHours(s, t);
  }
  const capacity = s.team?.members[userId]?.capacityHoursPerWeek ?? 0;
  return {
    closedThisWeek,
    closedLastWeek,
    cycleMedian: percentile(
      cycles.sort((a, b) => a - b),
      0.5,
    ),
    openHours,
    capacity,
    utilization: capacity ? (openHours / capacity) * 100 : 0,
    timeLoggedMs,
  };
}

/** Звіт по людях: залоговані години за період (з подій time.log). */
export function timeReport(
  s: State,
  events: readonly AnyEvent[],
  from: number,
  to: number,
): { userId: string; ms: number }[] {
  const rejected = new Set(s.rejected.map((r) => r.eventId));
  const m = new Map<string, number>();
  for (const e of events) {
    if (e.type !== 'time.log' || e.ts < from || e.ts > to || rejected.has(e.id)) continue;
    m.set(e.actor, (m.get(e.actor) ?? 0) + e.payload.ms);
  }
  return [...m].map(([userId, ms]) => ({ userId, ms })).sort((a, b) => b.ms - a.ms);
}
