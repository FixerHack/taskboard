// Повний звіт для дашборду: обчислюється у Web Worker.
import type { AnyEvent } from '../domain/events';
import {
  DAY,
  activityHeatmap,
  burn,
  cycleTimes,
  dailyHistory,
  onTime,
  personal,
  stateAt,
  statusSummary,
  throughput,
  timeReport,
  velocity,
  workload,
  type BurnPoint,
  type DayPoint,
  type Filter,
  type Heatmap,
  type OnTime,
  type Personal,
  type StatusSummary,
  type TimeStats,
  type VelocityBar,
  type WeekBar,
  type WorkloadReport,
} from './metrics';

export interface ReportParams {
  filter: Filter;
  /** Дата, на яку дивимось (історичний перегляд). */
  asOf: number;
  /** Період у днях; null — уся історія. */
  periodDays: number | null;
  unit: 'count' | 'hours';
  tz: number;
  personalUserId: string | null;
}

export interface Report {
  asOf: number;
  from: number;
  summary: StatusSummary;
  workload: WorkloadReport;
  history: DayPoint[];
  burn: BurnPoint[];
  throughput: WeekBar[];
  velocity: VelocityBar[];
  cycle: TimeStats;
  onTime: OnTime;
  heatmap: Heatmap;
  personal: Personal | null;
  time: { userId: string; ms: number }[];
  computeMs: number;
}

export function buildReport(events: readonly AnyEvent[], p: ReportParams): Report {
  const t0 = performance.now();
  const s = stateAt(events, p.asOf);
  const firstTs = events.length ? Math.min(...events.slice(0, 50).map((e) => e.ts)) : p.asOf;
  const from = p.periodDays === null ? firstTs : Math.max(firstTs, p.asOf - p.periodDays * DAY);
  const sprint = p.filter.sprintId ? s.sprints[p.filter.sprintId] : undefined;
  const histFrom = sprint ? Math.min(sprint.startAt, p.asOf) : from;
  const histTo = sprint ? Math.min(Math.max(sprint.endAt, sprint.closedAt ?? 0), p.asOf) : p.asOf;
  // Не більше року денних точок
  const history = dailyHistory(events, p.filter, Math.max(histFrom, histTo - 365 * DAY), histTo, p.tz);
  return {
    asOf: p.asOf,
    from,
    summary: statusSummary(s, p.filter, p.asOf, p.periodDays),
    workload: workload(s, p.filter, p.asOf, p.periodDays),
    history,
    burn: burn(history, p.unit, sprint ? { start: sprint.startAt, end: sprint.endAt } : undefined),
    throughput: throughput(s, p.filter, from, p.asOf, p.tz),
    velocity: velocity(s, p.filter.projectId ?? null),
    cycle: cycleTimes(s, p.filter, from, p.asOf),
    onTime: onTime(s, p.filter, from, p.asOf),
    heatmap: activityHeatmap(s, events, Math.max(from, p.asOf - 12 * 7 * DAY), p.asOf, p.tz),
    personal: p.personalUserId ? personal(s, p.personalUserId, p.asOf, p.tz) : null,
    time: timeReport(s, events, from, p.asOf),
    computeMs: performance.now() - t0,
  };
}
