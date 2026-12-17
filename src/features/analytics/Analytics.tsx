import { hasManyProjects } from '../../app/selectors';
// Дашборд команди та особистий дашборд. Розрахунок — у Web Worker; UI не блокується.
import { useEffect, useMemo, useState } from 'preact/hooks';
import { useApp, useStore } from '../../app/context';
import { navigate, setQuery, type Route } from '../../app/router';
import { fmtDate, fmtDuration, fmtHours, fmtPct, toDateInput, fromDateInput } from '../../app/format';
import { isLead } from '../../domain/permissions';
import type { StatusCategory } from '../../domain/types';
import { requestReport } from '../../analytics/client';
import type { Report, ReportParams } from '../../analytics/report';
import {
  ChartFrame,
  Donut,
  HStackBars,
  HeatmapChart,
  Stat,
  TimeChart,
  VBars,
  type Slice,
} from '../../charts/Charts';
import { download, csvCell } from '../settings/dataTransfer';
import { t } from '../../i18n';

// Категорії workflow → фіксовані категоріальні слоти 1–6 (колір іде за сутністю)
const CAT_COLOR: Record<StatusCategory, string> = {
  proposed: 'var(--series-1)',
  backlog: 'var(--series-2)',
  todo: 'var(--series-3)',
  doing: 'var(--series-4)',
  review: 'var(--series-5)',
  done: 'var(--series-6)',
};
const CATS: StatusCategory[] = ['proposed', 'backlog', 'todo', 'doing', 'review', 'done'];

export default function Analytics({ personal, route }: { personal: boolean; route: Route }) {
  const store = useStore();
  const data = useApp((s) => s.data);
  const me = useApp((s) => s.me)!;
  const many = useApp((s) => hasManyProjects(s.data));
  const lead = isLead(data, me);
  const q = route.query;
  const projectId = q.get('project') || null;
  const sprintId = q.get('sprint') || null;
  const period = q.get('period') ?? '30';
  const unit = (q.get('unit') as 'count' | 'hours' | null) ?? 'count';
  const asOfParam = q.get('asOf');
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState('');

  const params = useMemo<ReportParams>(
    () => ({
      filter: { projectId, sprintId, userId: personal ? me : null },
      asOf: asOfParam ? (fromDateInput(asOfParam) ?? Date.now()) : Math.ceil(Date.now() / 60_000) * 60_000,
      periodDays: period === 'all' ? null : Number(period),
      unit,
      tz: new Date().getTimezoneOffset(),
      personalUserId: personal ? me : null,
    }),
    [projectId, sprintId, period, unit, asOfParam, personal, me],
  );

  useEffect(() => {
    let alive = true;
    requestReport(store, params)
      .then((r) => alive && (setReport(r), setError('')))
      .catch((e: Error) => alive && e.message !== 'stale' && setError(e.message));
    return () => {
      alive = false;
    };
  }, [params, data]);

  const set = (k: string, v: string | null) => setQuery({ [k]: v }, true);
  const toList = (query: Record<string, string>) =>
    navigate(projectId ? `/p/${projectId}/list` : '/all', {
      ...query,
      sprint: sprintId,
      assignee: personal ? me : (query.assignee ?? null),
    });
  const memberName = (id: string) => data.team!.members[id]?.name ?? id;
  const fmtDay = (d: number) => fmtDate(d);

  return (
    <div class="page analytics">
      <div class="page__head">
        <h1>{personal ? t('nav.myStats') : t('nav.analytics')}</h1>
        {report && (
          <span class="muted small">{t('analytics.computed', { ms: Math.round(report.computeMs) })}</span>
        )}
      </div>
      <div class="filters" role="group" aria-label={t('filter.title')}>
        {many && (
          <select
            value={projectId ?? ''}
            onChange={(e) => set('project', (e.target as HTMLSelectElement).value || null)}
            aria-label={t('task.project')}
          >
            <option value="">{t('filter.allProjects')}</option>
            {Object.values(data.projects).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        )}
        <select
          value={sprintId ?? ''}
          onChange={(e) => set('sprint', (e.target as HTMLSelectElement).value || null)}
          aria-label={t('task.sprint')}
        >
          <option value="">{t('filter.anySprint')}</option>
          {Object.values(data.sprints)
            .filter((s) => !projectId || s.projectId === projectId)
            .map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
        </select>
        <select
          value={period}
          onChange={(e) => set('period', (e.target as HTMLSelectElement).value)}
          aria-label={t('analytics.period')}
        >
          <option value="7">{t('analytics.days', { n: 7 })}</option>
          <option value="30">{t('analytics.days', { n: 30 })}</option>
          <option value="90">{t('analytics.days', { n: 90 })}</option>
          <option value="all">{t('analytics.allTime')}</option>
        </select>
        <select
          value={unit}
          onChange={(e) => set('unit', (e.target as HTMLSelectElement).value === 'count' ? null : 'hours')}
          aria-label={t('analytics.unit')}
        >
          <option value="count">{t('analytics.byCount')}</option>
          <option value="hours">{t('analytics.byHours')}</option>
        </select>
        <label class="row small">
          {t('analytics.asOf')}
          <input
            type="date"
            value={asOfParam ?? toDateInput(Date.now())}
            max={toDateInput(Date.now())}
            onChange={(e) => set('asOf', (e.target as HTMLInputElement).value || null)}
          />
        </label>
        {asOfParam && (
          <button class="btn btn--sm btn--ghost" onClick={() => set('asOf', null)}>
            {t('analytics.today')}
          </button>
        )}
        {report && (
          <button class="btn btn--sm" onClick={() => exportReport(report, memberName)}>
            {t('analytics.exportMd')}
          </button>
        )}
      </div>
      {asOfParam && (
        <div class="banner">
          {t('analytics.historical', {
            date: fmtDate(params.asOf, { day: 'numeric', month: 'long', year: 'numeric' }),
          })}
        </div>
      )}
      {error && <div class="banner banner--warn">{error}</div>}
      {!report ? (
        <div class="loading">{t('common.loading')}</div>
      ) : (
        <Dashboard
          report={report}
          personal={personal}
          lead={lead}
          unit={unit}
          memberName={memberName}
          fmtDay={fmtDay}
          toList={toList}
        />
      )}
    </div>
  );
}

function Dashboard({
  report: r,
  personal,
  lead,
  unit,
  memberName,
  fmtDay,
  toList,
}: {
  report: Report;
  personal: boolean;
  lead: boolean;
  unit: 'count' | 'hours';
  memberName: (id: string) => string;
  fmtDay: (d: number) => string;
  toList: (q: Record<string, string>) => void;
}) {
  const sum = r.summary;
  const val = (c: StatusCategory) =>
    unit === 'count' ? sum.byCategory[c].count : Math.round(sum.byCategory[c].hours);
  const slices: Slice[] = CATS.filter((c) => c !== 'proposed' || sum.byCategory.proposed.count > 0).map(
    (c) => ({
      key: c,
      label: t(`category.${c}`),
      value: val(c),
      color: CAT_COLOR[c],
    }),
  );
  const totalVal = slices.reduce((a, s) => a + s.value, 0);
  const donePct = totalVal ? (val('done') / totalVal) * 100 : 0;
  const w = r.workload;

  return (
    <div class="dash">
      {personal && r.personal && (
        <div class="stats">
          <Stat
            label={t('stats.closedWeek')}
            value={String(r.personal.closedThisWeek)}
            sub={t('stats.lastWeek', { n: r.personal.closedLastWeek })}
          />
          <Stat
            label={t('stats.cycle')}
            value={`${Math.round(r.personal.cycleMedian * 10) / 10} ${t('unit.d')}`}
            sub={t('stats.median30')}
          />
          <Stat
            label={t('stats.myLoad')}
            value={r.personal.capacity ? fmtPct(r.personal.utilization) : '—'}
            sub={
              r.personal.capacity
                ? `${fmtHours(r.personal.openHours)} / ${fmtHours(r.personal.capacity)}`
                : `${fmtHours(r.personal.openHours)} · ${t('member.capacityUnset')}`
            }
            status={
              !r.personal.capacity
                ? undefined
                : r.personal.utilization > 100
                  ? 'critical'
                  : r.personal.utilization >= 80
                    ? 'warning'
                    : 'good'
            }
          />
          <Stat label={t('stats.timeLogged')} value={fmtDuration(r.personal.timeLoggedMs)} />
        </div>
      )}
      <div class="stats">
        <Stat
          label={t('category.done')}
          value={String(sum.byCategory.done.count)}
          sub={t('stats.inPeriod', { n: sum.doneInPeriod })}
        />
        <Stat
          label={t('stats.inProgress')}
          value={String(sum.byCategory.doing.count + sum.byCategory.review.count)}
        />
        <Stat
          label={t('stats.notDone')}
          value={String(sum.byCategory.todo.count + sum.byCategory.backlog.count)}
        />
        <Stat
          label={t('task.overdue')}
          value={String(sum.overdue)}
          status={sum.overdue > 0 ? 'critical' : 'good'}
        />
        <Stat
          label={t('stats.onTime')}
          value={r.onTime.withDue ? fmtPct(r.onTime.pct) : '—'}
          sub={
            r.onTime.late ? t('stats.avgLate', { n: Math.round(r.onTime.avgLateDays * 10) / 10 }) : undefined
          }
        />
      </div>
      <div class="charts">
        <ChartFrame
          title={t('chart.doneVsNot')}
          subtitle={unit === 'count' ? t('analytics.byCount') : t('analytics.byHours')}
          legend={slices.map((s) => ({ label: s.label, color: s.color }))}
          table={{
            head: [t('task.status'), unit === 'count' ? t('analytics.tasks') : t('unit.hours')],
            rows: slices.map((s) => [s.label, s.value]),
          }}
        >
          <Donut
            slices={slices}
            center={fmtPct(donePct)}
            centerLabel={t('category.done')}
            onPick={(k) => toList({ cat: k })}
          />
        </ChartFrame>

        {!personal && (
          <ChartFrame
            title={t('chart.workload')}
            subtitle={t('chart.workloadSub')}
            wide
            legend={(['backlog', 'todo', 'doing', 'review'] as const).map((c) => ({
              label: t(`category.${c}`),
              color: CAT_COLOR[c],
            }))}
            table={{
              head: [
                t('workload.person'),
                t('analytics.tasks'),
                t('unit.hours'),
                t('chart.share'),
                t('chart.utilization'),
                t('chart.doneInPeriod'),
              ],
              rows: w.members.map((m) => [
                m.name,
                m.openCount,
                m.openHours,
                fmtPct(m.shareOfTeam),
                m.capacity ? fmtPct(m.utilization) : '—',
                m.doneCount,
              ]),
            }}
          >
            <HStackBars
              unit={t('unit.h')}
              onPick={(id) => toList({ assignee: id })}
              rows={w.members.map((m) => ({
                key: m.userId,
                label: m.name,
                marker: m.capacity,
                segments: (['backlog', 'todo', 'doing', 'review'] as const).map((c) => ({
                  label: t(`category.${c}`),
                  value: m.byCategory[c].hours,
                  color: CAT_COLOR[c],
                })),
                note: (
                  <span
                    class={`load-badge load-badge--${m.utilization > 100 ? 'critical' : m.utilization >= 80 ? 'warning' : 'good'}`}
                  >
                    <span aria-hidden="true">
                      {m.utilization > 100 ? '⚠' : m.utilization >= 80 ? '!' : '✓'}
                    </span>{' '}
                    {m.capacity ? fmtPct(m.utilization) : '—'}
                    <small> · {fmtPct(m.shareOfTeam)}</small>
                  </span>
                ),
              }))}
            />
            {w.unassignedCount > 0 && (
              <p class="muted small">
                {t('chart.unassigned', { n: w.unassignedCount, h: Math.round(w.unassignedHours) })}
              </p>
            )}
          </ChartFrame>
        )}

        {!personal && (
          <section class="chart">
            <header class="chart__head">
              <div>
                <h3>{t('chart.balance')}</h3>
                <p class="chart__sub">{t('chart.balanceSub')}</p>
              </div>
            </header>
            <div class="stats">
              <Stat
                label={t('chart.gini')}
                value={(Math.round(w.gini * 100) / 100).toFixed(2)}
                sub={
                  w.gini < 0.2 ? t('chart.even') : w.gini < 0.35 ? t('chart.uneven') : t('chart.veryUneven')
                }
                status={w.gini < 0.2 ? 'good' : w.gini < 0.35 ? 'warning' : 'critical'}
              />
              <Stat label={t('chart.cv')} value={(Math.round(w.cv * 100) / 100).toFixed(2)} />
            </div>
            <ul class="plain hints">
              {w.overloaded.map((o) => (
                <li key={o.userId}>
                  ⚠ {t('chart.overloaded', { name: o.name, pct: Math.round(o.utilization) })}
                </li>
              ))}
              {w.free.map((f) => (
                <li key={f.userId}>
                  ✓{' '}
                  {t('chart.free', {
                    name: f.name,
                    pct: Math.round(100 - f.utilization),
                    h: Math.round(f.freeHours),
                  })}
                </li>
              ))}
              {w.overloaded.length === 0 && w.free.length === 0 && (
                <li class="muted">{t('chart.balanced')}</li>
              )}
            </ul>
            {lead && (w.overloaded.length > 0 || w.unassignedCount > 0) && (
              <a class="btn btn--primary btn--sm" href="#/distribute">
                {t('chart.redistribute')}
              </a>
            )}
          </section>
        )}

        <ChartFrame
          title={t('chart.burndown')}
          subtitle={t('chart.burndownSub')}
          legend={[
            { label: t('chart.remaining'), color: 'var(--series-1)' },
            { label: t('chart.ideal'), color: 'var(--viz-ink-2)', dashed: true },
          ]}
          table={{
            head: [t('chart.day'), t('chart.remaining'), t('chart.ideal')],
            rows: r.burn.map((p) => [fmtDay(p.day), p.remaining, p.ideal ?? '']),
          }}
        >
          <TimeChart
            xs={r.burn.map((p) => p.day)}
            fmtX={fmtDay}
            series={[
              {
                label: t('chart.remaining'),
                color: 'var(--series-1)',
                values: r.burn.map((p) => p.remaining),
              },
              {
                label: t('chart.ideal'),
                color: 'var(--viz-ink-2)',
                values: r.burn.map((p) => p.ideal),
                dashed: true,
              },
            ]}
          />
        </ChartFrame>

        <ChartFrame
          title={t('chart.burnup')}
          subtitle={t('chart.burnupSub')}
          legend={[
            { label: t('chart.scope'), color: 'var(--series-1)' },
            { label: t('category.done'), color: 'var(--series-2)' },
          ]}
          table={{
            head: [t('chart.day'), t('chart.scope'), t('category.done')],
            rows: r.burn.map((p) => [fmtDay(p.day), p.scope, p.done]),
          }}
        >
          <TimeChart
            xs={r.burn.map((p) => p.day)}
            fmtX={fmtDay}
            series={[
              { label: t('chart.scope'), color: 'var(--series-1)', values: r.burn.map((p) => p.scope) },
              { label: t('category.done'), color: 'var(--series-2)', values: r.burn.map((p) => p.done) },
            ]}
          />
        </ChartFrame>

        <ChartFrame
          title={t('chart.throughput')}
          subtitle={t('chart.throughputSub')}
          legend={[
            { label: t('chart.closed'), color: 'var(--series-1)' },
            { label: t('chart.avg4'), color: 'var(--viz-ink-2)' },
          ]}
          table={{
            head: [t('chart.week'), t('chart.closed'), t('unit.hours'), t('chart.avg4')],
            rows: r.throughput.map((b) => [fmtDay(b.week), b.count, b.hours, b.avg]),
          }}
        >
          <VBars
            bars={r.throughput.map((b) => ({
              key: String(b.week),
              label: fmtDay(b.week),
              values: [b.count],
            }))}
            series={[{ label: t('chart.closed'), color: 'var(--series-1)' }]}
            line={{ label: t('chart.avg4'), values: r.throughput.map((b) => b.avg) }}
          />
        </ChartFrame>

        {r.velocity.length > 0 && (
          <ChartFrame
            title={t('chart.velocity')}
            subtitle={t('chart.velocitySub')}
            legend={[
              { label: t('chart.committed'), color: 'var(--series-1)' },
              { label: t('chart.completed'), color: 'var(--series-2)' },
            ]}
            table={{
              head: [t('task.sprint'), t('chart.committed'), t('chart.completed'), t('unit.hours')],
              rows: r.velocity.map((v) => [v.name, v.committed, v.completedCount, v.completedHours]),
            }}
          >
            <VBars
              bars={r.velocity.map((v) => ({
                key: v.sprintId,
                label: v.name,
                values: [v.committed, v.completedCount],
              }))}
              series={[
                { label: t('chart.committed'), color: 'var(--series-1)' },
                { label: t('chart.completed'), color: 'var(--series-2)' },
              ]}
            />
          </ChartFrame>
        )}

        <ChartFrame
          title={t('chart.cfd')}
          subtitle={t('chart.cfdSub')}
          wide
          legend={CATS.map((c) => ({ label: t(`category.${c}`), color: CAT_COLOR[c] }))}
          table={{
            head: [t('chart.day'), ...CATS.map((c) => t(`category.${c}`))],
            rows: r.history.map((p) => [
              fmtDay(p.day),
              ...CATS.map((c) => (unit === 'count' ? p.counts[c] : p.hours[c])),
            ]),
          }}
        >
          <TimeChart
            stacked
            xs={r.history.map((p) => p.day)}
            fmtX={fmtDay}
            series={[...CATS].reverse().map((c) => ({
              label: t(`category.${c}`),
              color: CAT_COLOR[c],
              values: r.history.map((p) => (unit === 'count' ? p.counts[c] : p.hours[c])),
            }))}
          />
        </ChartFrame>

        <ChartFrame
          title={t('chart.cycle')}
          subtitle={t('chart.cycleSub', {
            m: round1(r.cycle.cycleMedian),
            p: round1(r.cycle.cycleP85),
            lm: round1(r.cycle.leadMedian),
            lp: round1(r.cycle.leadP85),
          })}
          table={{
            head: [t('chart.days'), t('analytics.tasks')],
            rows: r.cycle.histogram.map((h) => [`${h.from}–${h.to === Infinity ? '∞' : h.to}`, h.count]),
          }}
        >
          <div class="stats stats--compact">
            <Stat
              label={t('chart.cycleMedian')}
              value={`${round1(r.cycle.cycleMedian)} ${t('unit.d')}`}
              sub={`p85 ${round1(r.cycle.cycleP85)}`}
            />
            <Stat
              label={t('chart.leadMedian')}
              value={`${round1(r.cycle.leadMedian)} ${t('unit.d')}`}
              sub={`p85 ${round1(r.cycle.leadP85)}`}
            />
          </div>
          <VBars
            bars={r.cycle.histogram.map((h) => ({
              key: String(h.from),
              label: `${h.from}–${h.to === Infinity ? '∞' : h.to}${t('unit.d')}`,
              values: [h.count],
            }))}
            series={[{ label: t('analytics.tasks'), color: 'var(--series-1)' }]}
          />
        </ChartFrame>

        <section class="chart">
          <header class="chart__head">
            <div>
              <h3>{t('chart.onTime')}</h3>
              <p class="chart__sub">{t('chart.onTimeSub', { ok: r.onTime.onTime, n: r.onTime.withDue })}</p>
            </div>
          </header>
          <div class="hero">{r.onTime.withDue ? fmtPct(r.onTime.pct) : '—'}</div>
          <h4>
            {t('chart.overdueList')} ({r.onTime.overdue.length})
          </h4>
          <ul class="plain overdue">
            {r.onTime.overdue.slice(0, 10).map((o) => (
              <li key={o.id}>
                <a
                  href={`#/analytics?task=${o.id}`}
                  onClick={(e) => (e.preventDefault(), setQuery({ task: o.id }))}
                >
                  {o.title}
                </a>
                <span class="muted small">
                  {o.assigneeId ? memberName(o.assigneeId) : t('task.unassigned')} ·{' '}
                  <span class="text-danger">⚠ {t('chart.daysLate', { n: Math.ceil(o.daysLate) })}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>

        {!personal && (
          <ChartFrame
            title={t('chart.heatmap')}
            subtitle={t('chart.heatmapSub')}
            wide
            table={{
              head: [t('workload.person'), t('chart.events')],
              rows: r.heatmap.rows.map((x) => [memberName(x.userId), x.counts.reduce((a, b) => a + b, 0)]),
            }}
          >
            <HeatmapChart
              days={r.heatmap.days}
              max={r.heatmap.max}
              fmtX={fmtDay}
              rows={r.heatmap.rows.map((x) => ({ label: memberName(x.userId), counts: x.counts }))}
            />
          </ChartFrame>
        )}

        {r.time.length > 0 && (
          <ChartFrame
            title={t('chart.time')}
            subtitle={t('chart.timeSub')}
            table={{
              head: [t('workload.person'), t('unit.hours')],
              rows: r.time.map((x) => [memberName(x.userId), x.ms / 3600_000]),
            }}
          >
            <VBars
              bars={r.time.map((x) => ({
                key: x.userId,
                label: memberName(x.userId),
                values: [x.ms / 3600_000],
              }))}
              series={[{ label: t('unit.hours'), color: 'var(--series-1)' }]}
              unit={t('unit.h')}
            />
          </ChartFrame>
        )}
      </div>
    </div>
  );
}

const round1 = (x: number) => Math.round(x * 10) / 10;

function exportReport(r: Report, name: (id: string) => string): void {
  const md = [
    `# ${t('nav.analytics')} — ${new Date(r.asOf).toLocaleDateString()}`,
    '',
    `| ${t('task.status')} | ${t('analytics.tasks')} | ${t('unit.hours')} |`,
    '|---|---|---|',
    ...CATS.map(
      (c) =>
        `| ${t(`category.${c}`)} | ${r.summary.byCategory[c].count} | ${round1(r.summary.byCategory[c].hours)} |`,
    ),
    '',
    `${t('task.overdue')}: ${r.summary.overdue} · ${t('stats.onTime')}: ${round1(r.onTime.pct)}%`,
    '',
    `## ${t('chart.workload')}`,
    '',
    `| ${t('workload.person')} | ${t('analytics.tasks')} | ${t('unit.hours')} | ${t('chart.share')} | ${t('chart.utilization')} |`,
    '|---|---|---|---|---|',
    ...r.workload.members.map(
      (m) =>
        `| ${m.name} | ${m.openCount} | ${round1(m.openHours)} | ${round1(m.shareOfTeam)}% | ${m.capacity ? round1(m.utilization) + '%' : '—'} |`,
    ),
    '',
    `${t('chart.gini')}: ${round1(r.workload.gini * 100) / 100}`,
    '',
    `## ${t('chart.cycle')}`,
    '',
    `${t('chart.cycleMedian')}: ${round1(r.cycle.cycleMedian)} · p85 ${round1(r.cycle.cycleP85)} · ${t('chart.leadMedian')}: ${round1(r.cycle.leadMedian)}`,
  ].join('\n');
  download(`report-${new Date(r.asOf).toISOString().slice(0, 10)}.md`, md, 'text/markdown');
  const csv = [
    ['person', 'open_tasks', 'open_hours', 'share_pct', 'utilization_pct', 'done_in_period'].join(','),
    ...r.workload.members.map((m) =>
      [
        name(m.userId),
        m.openCount,
        round1(m.openHours),
        round1(m.shareOfTeam),
        m.capacity ? round1(m.utilization) : '',
        m.doneCount,
      ]
        .map(csvCell)
        .join(','),
    ),
  ].join('\n');
  download(
    `workload-${new Date(r.asOf).toISOString().slice(0, 10)}.csv`,
    '﻿' + csv,
    'text/csv;charset=utf-8',
  );
}
