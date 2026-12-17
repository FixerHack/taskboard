// Панель Lead «Розподіл»: зліва нерозподілені задачі, справа учасники з навантаженням.
// Перетягування задачі на людину = призначення. Також — схвалення пропозицій.
import { useMemo, useRef, useState } from 'preact/hooks';
import { useApp, useStore } from '../../app/context';
import { setQuery } from '../../app/router';
import { assignDraft } from '../../app/actions';
import {
  assignableMembers,
  liveTasks,
  loadColor,
  openLoadByMember,
  hasManyProjects,
} from '../../app/selectors';
import { fmtDate, fmtHours, fmtPct, PRIORITY_COLORS } from '../../app/format';
import { estimateHours, statusCategory } from '../../domain/defaults';
import { isLead } from '../../domain/permissions';
import type { Task } from '../../domain/types';
import { t } from '../../i18n';
import { Avatar } from '../../ui/Avatar';

export function Distribute() {
  const store = useStore();
  const data = useApp((s) => s.data);
  const me = useApp((s) => s.me)!;
  const many = useApp((s) => hasManyProjects(s.data));
  const [hover, setHover] = useState<string | null>(null);
  const [project, setProject] = useState('');
  const dragging = useRef<string | null>(null);
  const members = assignableMembers(data);
  const load = openLoadByMember(data);
  const unassigned = useMemo(
    () =>
      liveTasks(data)
        .filter((x) => !x.assigneeId && (!project || x.projectId === project))
        .filter((x) => {
          const c = statusCategory(data, x.status);
          return c !== 'done' && c !== 'proposed';
        })
        .sort((a, b) => a.priority - b.priority || (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity)),
    [data, project],
  );
  if (!isLead(data, me)) return <div class="empty">{t('perm.leadOnly')}</div>;
  const proposed = liveTasks(data).filter((x) => statusCategory(data, x.status) === 'proposed');
  const assign = (taskId: string, userId: string | null) => store.dispatch(assignDraft(taskId, userId));
  const firstTodo = data.team!.settings.workflow.find(
    (w) => w.category === 'todo' || w.category === 'backlog',
  );

  const dragProps = (task: Task) => ({
    draggable: true,
    onDragStart: (e: DragEvent) => {
      dragging.current = task.id;
      e.dataTransfer?.setData('text/plain', task.id);
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
    },
    onDragEnd: () => {
      dragging.current = null;
      setHover(null);
    },
  });
  const dropProps = (userId: string | null, key: string) => ({
    onDragOver: (e: DragEvent) => {
      e.preventDefault();
      if (hover !== key) setHover(key);
    },
    onDragLeave: () => setHover(null),
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      const id = e.dataTransfer?.getData('text/plain') || dragging.current;
      setHover(null);
      if (id && data.tasks[id]?.assigneeId !== userId) assign(id, userId);
    },
  });

  return (
    <div class="page distribute">
      <div class="page__head">
        <h1>{t('nav.distribute')}</h1>
        {many && (
          <select
            value={project}
            onChange={(e) => setProject((e.target as HTMLSelectElement).value)}
            aria-label={t('task.project')}
          >
            <option value="">{t('filter.allProjects')}</option>
            {Object.values(data.projects)
              .filter((p) => !p.archived)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
          </select>
        )}
      </div>
      {proposed.length > 0 && (
        <section class="panel">
          <h2>
            {t('distribute.proposals')} <span class="count">{proposed.length}</span>
          </h2>
          <ul class="plain proposals">
            {proposed.map((x) => (
              <li key={x.id} class="row">
                <a href={`#/distribute?task=${x.id}`}>{x.title}</a>
                <span class="muted small">{data.team!.members[x.authorId]?.name}</span>
                <span class="row__spacer" />
                {firstTodo && (
                  <button
                    class="btn btn--sm btn--primary"
                    onClick={() =>
                      store.dispatch({
                        type: 'task.approve',
                        entity: x.id,
                        payload: { status: firstTodo.id },
                      })
                    }
                  >
                    {t('task.approve')}
                  </button>
                )}
                <button
                  class="btn btn--sm btn--ghost"
                  onClick={() => store.dispatch({ type: 'task.delete', entity: x.id, payload: {} })}
                >
                  {t('task.reject')}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <p class="muted small">{t('distribute.hint')}</p>
      <div class="distribute__grid">
        <section
          class={`dcol dcol--pool ${hover === 'pool' ? 'is-over' : ''}`}
          {...dropProps(null, 'pool')}
          aria-label={t('distribute.unassigned')}
        >
          <h2>
            {t('distribute.unassigned')} <span class="count">{unassigned.length}</span>
          </h2>
          <div class="dcol__list">
            {unassigned.map((x) => (
              <MiniCard key={x.id} task={x} hours={estimateHours(data, x)} dragProps={dragProps(x)} />
            ))}
            {unassigned.length === 0 && <p class="muted">{t('distribute.allAssigned')}</p>}
          </div>
        </section>
        {members.map((m) => {
          const l = load[m.userId] ?? { count: 0, hours: 0 };
          const pct = m.capacityHoursPerWeek > 0 ? (l.hours / m.capacityHoursPerWeek) * 100 : 0;
          const mine = liveTasks(data).filter(
            (x) => x.assigneeId === m.userId && statusCategory(data, x.status) !== 'done',
          );
          return (
            <section
              key={m.userId}
              class={`dcol ${hover === m.userId ? 'is-over' : ''}`}
              {...dropProps(m.userId, m.userId)}
              aria-label={m.name}
            >
              <header class="dcol__head">
                <Avatar member={m} size={28} />
                <div>
                  <strong>{m.name}</strong>
                  <div class="muted small">
                    {t('distribute.tasks', { n: l.count })} · {fmtHours(l.hours)}
                    {m.capacityHoursPerWeek > 0 && ` / ${fmtHours(m.capacityHoursPerWeek)}`}
                  </div>
                </div>
              </header>
              {m.capacityHoursPerWeek > 0 && (
                <div
                  class={`meter meter--${loadColor(pct)}`}
                  role="meter"
                  aria-valuenow={Math.round(pct)}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label={t('distribute.load')}
                >
                  <span style={{ width: `${Math.min(pct, 100)}%` }} />
                  <em>{fmtPct(pct)}</em>
                </div>
              )}
              <div class="dcol__list">
                {mine.map((x) => (
                  <MiniCard key={x.id} task={x} hours={estimateHours(data, x)} dragProps={dragProps(x)} />
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

function MiniCard({
  task,
  hours,
  dragProps,
}: {
  task: Task;
  hours: number;
  dragProps: Record<string, unknown>;
}) {
  return (
    <div
      class="minicard"
      {...dragProps}
      tabIndex={0}
      data-task={task.id}
      onClick={() => setQuery({ task: task.id })}
      role="button"
      aria-label={task.title}
    >
      <span class="prio" style={{ background: PRIORITY_COLORS[task.priority] }} />
      <span class="minicard__title">{task.title}</span>
      <span class="muted small">
        {hours ? fmtHours(hours) : ''} {task.dueAt ? fmtDate(task.dueAt) : ''}
      </span>
    </div>
  );
}
