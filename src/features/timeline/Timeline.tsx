// Легкий Gantt/Timeline: смуги від старту (або створення) до дедлайну, залежності, milestones.
import { useMemo, useState } from 'preact/hooks';
import { useApp } from '../../app/context';
import { setQuery } from '../../app/router';
import { liveTasks, startOfDay, hasManyProjects } from '../../app/selectors';
import { fmtDate } from '../../app/format';
import { statusCategory } from '../../domain/defaults';
import { t } from '../../i18n';

const DAY = 86_400_000;

export default function Timeline() {
  const data = useApp((s) => s.data);
  const many = useApp((s) => hasManyProjects(s.data));
  const [projectId, setProjectId] = useState('');
  const [zoom, setZoom] = useState(18);
  const now = Date.now();
  const tasks = useMemo(
    () =>
      liveTasks(data)
        .filter(
          (x) =>
            x.dueAt !== null &&
            (!projectId || x.projectId === projectId) &&
            statusCategory(data, x.status) !== 'proposed',
        )
        .sort((a, b) => (a.startedAt ?? a.createdAt) - (b.startedAt ?? b.createdAt))
        .slice(0, 300),
    [data, projectId],
  );
  if (tasks.length === 0) {
    return (
      <div class="page">
        <h1>{t('nav.timeline')}</h1>
        <div class="empty">{t('timeline.empty')}</div>
      </div>
    );
  }
  const start = startOfDay(
    Math.min(now - 7 * DAY, ...tasks.map((x) => Math.min(x.startedAt ?? x.createdAt, x.dueAt!))),
  );
  const end = startOfDay(Math.max(now + 14 * DAY, ...tasks.map((x) => x.dueAt!))) + DAY;
  const days = Math.round((end - start) / DAY);
  const LABEL = 220;
  const ROW = 26;
  const W = LABEL + days * zoom;
  const H = 30 + tasks.length * ROW;
  const x = (ts: number) => LABEL + ((ts - start) / DAY) * zoom;
  const rowOf = new Map(tasks.map((tk, i) => [tk.id, i]));
  const y = (i: number) => 30 + i * ROW;
  // Підпис першого дня показуємо, лише якщо він не наляже на мітку найближчого понеділка (~60px).
  const toMonday = (8 - new Date(start).getDay()) % 7;
  const firstLabelFits = toMonday === 0 || toMonday * zoom >= 60;

  return (
    <div class="page timeline">
      <div class="page__head">
        <h1>{t('nav.timeline')}</h1>
        {many && (
          <select
            value={projectId}
            onChange={(e) => setProjectId((e.target as HTMLSelectElement).value)}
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
        <label class="row small">
          {t('timeline.zoom')}
          <input
            type="range"
            min="6"
            max="40"
            value={zoom}
            onInput={(e) => setZoom(Number((e.target as HTMLInputElement).value))}
          />
        </label>
      </div>
      <div class="scroll-x gantt-wrap">
        <svg width={W} height={H} class="gantt" role="img" aria-label={t('nav.timeline')}>
          <defs>
            <marker
              id="arrow"
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M0,0L10,5L0,10z" class="gantt-arrow-head" />
            </marker>
          </defs>
          {Array.from({ length: days }, (_, i) => start + i * DAY).map((d, i) => {
            const date = new Date(d);
            const monday = date.getDay() === 1;
            return (
              <g key={d}>
                {(date.getDay() === 0 || date.getDay() === 6) && (
                  <rect x={x(d)} y={22} width={zoom} height={H} class="gantt-weekend" />
                )}
                {monday && <line x1={x(d)} x2={x(d)} y1={22} y2={H} class="viz-grid" />}
                {(monday || (i === 0 && firstLabelFits)) && (
                  <text x={x(d) + 2} y={14} class="viz-tick">
                    {fmtDate(d)}
                  </text>
                )}
              </g>
            );
          })}
          <line x1={x(now)} x2={x(now)} y1={18} y2={H} class="gantt-today" />
          {tasks.map((tk, i) =>
            tk.blockedBy.map((b) => {
              const j = rowOf.get(b);
              const bt = data.tasks[b];
              if (j === undefined || !bt) return null;
              const x1 = x(bt.dueAt!);
              const x2 = x(tk.startedAt ?? tk.createdAt);
              return (
                <path
                  key={tk.id + b}
                  d={`M${x1},${y(j) + ROW / 2}C${x1 + 20},${y(j) + ROW / 2} ${x2 - 20},${y(i) + ROW / 2} ${x2},${y(i) + ROW / 2}`}
                  class="gantt-dep"
                  marker-end="url(#arrow)"
                />
              );
            }),
          )}
          {tasks.map((tk, i) => {
            const s = tk.startedAt ?? tk.createdAt;
            const done = statusCategory(data, tk.status) === 'done';
            const late = !done && tk.dueAt! < now;
            const member = tk.assigneeId ? data.team!.members[tk.assigneeId] : undefined;
            return (
              <g key={tk.id} class="clickable" onClick={() => setQuery({ task: tk.id })}>
                <text x={8} y={y(i) + 17} class="viz-label">
                  {tk.title.length > 28 ? tk.title.slice(0, 27) + '…' : tk.title}
                </text>
                {tk.milestone ? (
                  <path
                    d={`M${x(tk.dueAt!)},${y(i) + 4}l9,9l-9,9l-9,-9z`}
                    class={`gantt-milestone ${done ? 'is-done' : ''}`}
                  >
                    <title>{tk.title}</title>
                  </path>
                ) : (
                  <rect
                    x={x(s)}
                    y={y(i) + 6}
                    width={Math.max(4, x(tk.dueAt!) - x(s))}
                    height={ROW - 12}
                    rx={4}
                    class={`gantt-bar ${done ? 'is-done' : ''} ${late ? 'is-late' : ''}`}
                    style={member ? { fill: member.color } : undefined}
                  >
                    <title>
                      {tk.title} · {fmtDate(s)} → {fmtDate(tk.dueAt)}
                      {late ? ` · ${t('task.overdue')}` : ''}
                    </title>
                  </rect>
                )}
              </g>
            );
          })}
        </svg>
      </div>
      <p class="muted small">{t('timeline.hint')}</p>
    </div>
  );
}
