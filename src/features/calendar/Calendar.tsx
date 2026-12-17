// Календар: місячна сітка задач за дедлайнами.
import { useMemo, useState } from 'preact/hooks';
import { useApp } from '../../app/context';
import { setQuery } from '../../app/router';
import { liveTasks, isOverdue, startOfDay } from '../../app/selectors';
import { fmtDate, PRIORITY_COLORS } from '../../app/format';
import { statusCategory } from '../../domain/defaults';
import type { Task } from '../../domain/types';
import { locale, t } from '../../i18n';

export default function Calendar() {
  const data = useApp((s) => s.data);
  const me = useApp((s) => s.me)!;
  const [month, setMonth] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
  });
  const [mine, setMine] = useState(false);
  const now = Date.now();
  const m = new Date(month);
  const first = new Date(m.getFullYear(), m.getMonth(), 1);
  const offset = (first.getDay() + 6) % 7; // тиждень з понеділка
  const gridStart = new Date(first.getFullYear(), first.getMonth(), 1 - offset);
  const days = Array.from(
    { length: 42 },
    (_, i) => new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i),
  );

  const byDay = useMemo(() => {
    const map = new Map<number, Task[]>();
    for (const x of liveTasks(data)) {
      if (x.dueAt === null || (mine && x.assigneeId !== me)) continue;
      const k = startOfDay(x.dueAt);
      map.set(k, [...(map.get(k) ?? []), x]);
    }
    return map;
  }, [data, mine, me]);

  const shift = (d: number) => setMonth(new Date(m.getFullYear(), m.getMonth() + d, 1).getTime());
  const weekdays = Array.from({ length: 7 }, (_, i) =>
    new Intl.DateTimeFormat(locale(), { weekday: 'short' }).format(new Date(2024, 0, 1 + i)),
  );
  const today = startOfDay(now);

  return (
    <div class="page calendar">
      <div class="page__head">
        <h1>{new Intl.DateTimeFormat(locale(), { month: 'long', year: 'numeric' }).format(month)}</h1>
        <div class="row">
          <button class="btn btn--sm" onClick={() => shift(-1)} aria-label={t('calendar.prev')}>
            ←
          </button>
          <button
            class="btn btn--sm"
            onClick={() => setMonth(new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime())}
          >
            {t('calendar.today')}
          </button>
          <button class="btn btn--sm" onClick={() => shift(1)} aria-label={t('calendar.next')}>
            →
          </button>
          <label class="check">
            <input
              type="checkbox"
              checked={mine}
              onChange={(e) => setMine((e.target as HTMLInputElement).checked)}
            />{' '}
            {t('calendar.onlyMine')}
          </label>
        </div>
      </div>
      <div class="cal" role="grid" aria-label={t('nav.calendar')}>
        {weekdays.map((w) => (
          <div key={w} class="cal__wd" role="columnheader">
            {w}
          </div>
        ))}
        {days.map((d) => {
          const k = d.getTime();
          const list = byDay.get(k) ?? [];
          return (
            <div
              key={k}
              role="gridcell"
              class={`cal__day ${d.getMonth() !== m.getMonth() ? 'is-out' : ''} ${k === today ? 'is-today' : ''}`}
              aria-label={fmtDate(k, { day: 'numeric', month: 'long' })}
            >
              <div class="cal__num">{d.getDate()}</div>
              {list.slice(0, 4).map((x) => (
                <button
                  key={x.id}
                  data-task={x.id}
                  class={`cal__task ${statusCategory(data, x.status) === 'done' ? 'is-done' : ''} ${isOverdue(data, x, now) ? 'is-overdue' : ''}`}
                  style={{ borderLeftColor: PRIORITY_COLORS[x.priority] }}
                  onClick={() => setQuery({ task: x.id })}
                  title={x.title}
                >
                  {x.title}
                </button>
              ))}
              {list.length > 4 && <span class="muted small">+{list.length - 4}</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
