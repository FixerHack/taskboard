import { hasManyProjects } from '../../app/selectors';
// Спринти: створення, старт/закриття, перенос незакритого, прогрес.
import { useState } from 'preact/hooks';
import { useApp, useStore } from '../../app/context';
import { fmtDate, fromDateInput, toDateInput } from '../../app/format';
import { estimateHours, statusCategory } from '../../domain/defaults';
import { isLead } from '../../domain/permissions';
import { ulid } from '../../domain/ulid';
import type { Sprint } from '../../domain/types';
import { t } from '../../i18n';

const DAY = 86_400_000;

export default function Sprints() {
  const store = useStore();
  const data = useApp((s) => s.data);
  const me = useApp((s) => s.me)!;
  const many = useApp((s) => hasManyProjects(s.data));
  const lead = isLead(data, me);
  const projects = Object.values(data.projects).filter((p) => !p.archived);
  const [projectId, setProjectId] = useState(projects[0]?.id ?? '');
  const list = Object.values(data.sprints)
    .filter((s) => s.projectId === projectId)
    .sort((a, b) => a.startAt - b.startAt);
  const last = list[list.length - 1];
  const [form, setForm] = useState({ name: '', start: '', end: '' });

  const create = (e: Event) => {
    e.preventDefault();
    const defStart = last ? last.endAt + 60_000 : Date.now();
    // fromDateInput повертає кінець дня; початок спринту — 00:00 обраного дня
    const startAt = form.start ? fromDateInput(form.start)! - (24 * 60 - 1) * 60_000 : defStart;
    const endAt = form.end ? fromDateInput(form.end)! : startAt + 14 * DAY - 60_000;
    if (endAt <= startAt) {
      store.toast(t('sprint.badDates'), 'error');
      return;
    }
    store.dispatch({
      type: 'sprint.create',
      entity: ulid(),
      payload: {
        projectId,
        name: form.name.trim() || `${t('task.sprint')} ${list.length + 1}`,
        startAt,
        endAt,
      },
    });
    setForm({ name: '', start: '', end: '' });
  };

  return (
    <div class="page">
      <div class="page__head">
        <h1>{t('nav.sprints')}</h1>
        {many && (
          <select
            value={projectId}
            onChange={(e) => setProjectId((e.target as HTMLSelectElement).value)}
            aria-label={t('task.project')}
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        )}
      </div>
      {list.length === 0 && <div class="empty">{t('sprint.empty')}</div>}
      <div class="sprints">
        {list.map((s) => (
          <SprintCard
            key={s.id}
            sprint={s}
            lead={lead}
            others={list.filter((x) => x.id !== s.id && x.state !== 'closed')}
          />
        ))}
      </div>
      {lead && projectId && (
        <form class="panel form grid4" onSubmit={create}>
          <input
            placeholder={t('sprint.name')}
            aria-label={t('sprint.name')}
            value={form.name}
            onInput={(e) => setForm({ ...form, name: (e.target as HTMLInputElement).value })}
          />
          <label class="field">
            <span class="field__label">{t('sprint.start')}</span>
            <input
              type="date"
              value={form.start || toDateInput(last ? last.endAt + DAY : Date.now())}
              onInput={(e) => setForm({ ...form, start: (e.target as HTMLInputElement).value })}
            />
          </label>
          <label class="field">
            <span class="field__label">{t('sprint.end')}</span>
            <input
              type="date"
              value={form.end || toDateInput((last ? last.endAt + DAY : Date.now()) + 13 * DAY)}
              onInput={(e) => setForm({ ...form, end: (e.target as HTMLInputElement).value })}
            />
          </label>
          <button class="btn btn--primary">{t('sprint.create')}</button>
        </form>
      )}
    </div>
  );
}

function SprintCard({ sprint: s, lead, others }: { sprint: Sprint; lead: boolean; others: Sprint[] }) {
  const store = useStore();
  const data = useApp((st) => st.data);
  const [carry, setCarry] = useState(others.find((o) => o.state === 'planned')?.id ?? '');
  const tasks = Object.values(data.tasks).filter((x) => !x.deleted && x.sprintId === s.id);
  const done = tasks.filter((x) => statusCategory(data, x.status) === 'done');
  const hours = tasks.reduce((a, x) => a + estimateHours(data, x), 0);
  const doneHours = done.reduce((a, x) => a + estimateHours(data, x), 0);
  const pct = tasks.length ? (done.length / tasks.length) * 100 : 0;
  const elapsed = Math.min(100, Math.max(0, ((Date.now() - s.startAt) / (s.endAt - s.startAt)) * 100));
  return (
    <section class={`panel sprint sprint--${s.state}`}>
      <header class="sprint__head">
        <div class="sprint__title">
          <h2>{s.name}</h2>
          <span class={`badge badge--${s.state}`}>{t(`sprint.state.${s.state}`)}</span>
          <span class="muted small sprint__dates">
            {fmtDate(s.startAt)} – {fmtDate(s.endAt)}
          </span>
        </div>
        <div class="sprint__links">
          <a
            class="btn btn--sm btn--ghost"
            href={`#/analytics?project=${s.projectId}&sprint=${s.id}&period=all`}
          >
            {t('chart.burndown')}
          </a>
          <a class="btn btn--sm btn--ghost" href={`#/p/${s.projectId}/board?sprint=${s.id}`}>
            {t('view.board')}
          </a>
        </div>
      </header>
      <p>
        {t('sprint.progress', {
          done: done.length,
          total: tasks.length,
          h: Math.round(doneHours),
          th: Math.round(hours),
        })}
        {s.state !== 'planned' && (
          <span class="muted small"> · {t('sprint.committed', { n: s.committed })}</span>
        )}
      </p>
      <div
        class="meter meter--ok"
        role="meter"
        aria-valuenow={Math.round(pct)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={t('sprint.done')}
      >
        <span style={{ width: `${pct}%` }} />
        <em>{Math.round(pct)}%</em>
      </div>
      {s.state === 'active' && <p class="muted small">{t('sprint.elapsed', { pct: Math.round(elapsed) })}</p>}
      {lead && s.state === 'planned' && (
        <button
          class="btn btn--primary btn--sm"
          onClick={() => store.dispatch({ type: 'sprint.start', entity: s.id, payload: {} })}
        >
          {t('sprint.startBtn')}
        </button>
      )}
      {lead && s.state === 'active' && (
        <div class="row">
          <label class="row small">
            {t('sprint.carryTo')}
            <select value={carry} onChange={(e) => setCarry((e.target as HTMLSelectElement).value)}>
              <option value="">{t('sprint.backlog')}</option>
              {others.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </label>
          <button
            class="btn btn--sm btn--danger"
            onClick={() =>
              confirm(t('sprint.confirmClose')) &&
              store.dispatch({ type: 'sprint.close', entity: s.id, payload: { carryOverTo: carry || null } })
            }
          >
            {t('sprint.close')}
          </button>
        </div>
      )}
    </section>
  );
}
