// Workload (як Asana): люди × тижні, години estimate проти ємності.
import { useMemo, useState } from 'preact/hooks';
import { useApp } from '../../app/context';
import { assignableMembers, liveTasks, loadColor, startOfDay } from '../../app/selectors';
import { fmtDate } from '../../app/format';
import { estimateHours, statusCategory } from '../../domain/defaults';
import { t } from '../../i18n';
import { Avatar } from '../../ui/Avatar';

const DAY = 86_400_000;

export function weekStart(ts: number): number {
  const d = new Date(startOfDay(ts));
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}

export default function Workload() {
  const data = useApp((s) => s.data);
  const [weeks, setWeeks] = useState(6);
  const start = weekStart(Date.now());
  const cols = Array.from({ length: weeks }, (_, i) => start + i * 7 * DAY);
  const members = assignableMembers(data);
  // Відкриті задачі розподіляємо на тиждень дедлайну (без дедлайну / прострочені — на поточний)
  const grid = useMemo(() => {
    const g: Record<string, number[]> = {};
    const noDue: Record<string, number> = {};
    for (const x of liveTasks(data)) {
      if (!x.assigneeId) continue;
      const cat = statusCategory(data, x.status);
      if (cat === 'done' || cat === 'proposed') continue;
      const h = estimateHours(data, x);
      const row = (g[x.assigneeId] ??= Array(weeks).fill(0));
      if (x.dueAt === null) {
        noDue[x.assigneeId] = (noDue[x.assigneeId] ?? 0) + h;
        continue;
      }
      const idx = Math.max(0, Math.floor((weekStart(x.dueAt) - start) / (7 * DAY)));
      if (idx < weeks) row[idx] = (row[idx] ?? 0) + h;
    }
    return { g, noDue };
  }, [data, weeks, start]);

  return (
    <div class="page">
      <div class="page__head">
        <h1>{t('nav.workload')}</h1>
        <select
          value={weeks}
          onChange={(e) => setWeeks(Number((e.target as HTMLSelectElement).value))}
          aria-label={t('workload.range')}
        >
          {[4, 6, 8, 12].map((n) => (
            <option key={n} value={n}>
              {t('workload.weeks', { n })}
            </option>
          ))}
        </select>
      </div>
      <p class="muted small">{t('workload.hint')}</p>
      <div class="scroll-x">
        <table class="workload">
          <thead>
            <tr>
              <th>{t('workload.person')}</th>
              {cols.map((c) => (
                <th key={c}>
                  {fmtDate(c)} – {fmtDate(c + 6 * DAY)}
                </th>
              ))}
              <th>{t('workload.noDue')}</th>
            </tr>
          </thead>
          <tbody>
            {members.map((m) => (
              <tr key={m.userId}>
                <th>
                  <span class="row">
                    <Avatar member={m} /> {m.name}
                  </span>
                  <span class="muted small">
                    {m.capacityHoursPerWeek
                      ? `${m.capacityHoursPerWeek} ${t('unit.hPerWeek')}`
                      : t('member.capacityUnset')}
                  </span>
                </th>
                {cols.map((c, i) => {
                  const h = grid.g[m.userId]?.[i] ?? 0;
                  const pct = m.capacityHoursPerWeek ? (h / m.capacityHoursPerWeek) * 100 : 0;
                  return (
                    <td
                      key={c}
                      class={`wl wl--${h ? loadColor(pct) : 'empty'}`}
                      title={
                        m.capacityHoursPerWeek
                          ? `${Math.round(h * 10) / 10} / ${m.capacityHoursPerWeek} ${t('unit.h')}`
                          : `${Math.round(h * 10) / 10} ${t('unit.h')}`
                      }
                    >
                      <div class="wl__bar" style={{ height: `${Math.min(100, pct)}%` }} />
                      <span>{h ? Math.round(h * 10) / 10 : ''}</span>
                    </td>
                  );
                })}
                <td class="muted">
                  {grid.noDue[m.userId] ? Math.round(grid.noDue[m.userId]! * 10) / 10 : ''}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
