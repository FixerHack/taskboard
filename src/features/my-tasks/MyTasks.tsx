// My Tasks: мої незакриті задачі, згруповані за терміном.
import { useMemo } from 'preact/hooks';
import { useApp } from '../../app/context';
import { setQuery } from '../../app/router';
import { isDueSoon, isOverdue, liveTasks, startOfDay } from '../../app/selectors';
import { statusCategory } from '../../domain/defaults';
import type { Task } from '../../domain/types';
import { t } from '../../i18n';
import { TaskCard } from '../board/TaskCard';
import { isBlocked } from '../board/Board';

const DAY = 86_400_000;

export function MyTasks() {
  const data = useApp((s) => s.data);
  const me = useApp((s) => s.me)!;
  const now = Date.now();
  const groups = useMemo(() => {
    const mine = liveTasks(data).filter(
      (x) => x.assigneeId === me && statusCategory(data, x.status) !== 'done',
    );
    const sod = startOfDay(now);
    const g: Record<string, Task[]> = { overdue: [], today: [], week: [], later: [], nodate: [] };
    for (const x of mine) {
      if (x.dueAt === null) g.nodate!.push(x);
      else if (x.dueAt < now) g.overdue!.push(x);
      else if (x.dueAt < sod + DAY) g.today!.push(x);
      else if (x.dueAt < sod + 7 * DAY) g.week!.push(x);
      else g.later!.push(x);
    }
    for (const k of Object.keys(g))
      g[k]!.sort((a, b) => (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity) || a.priority - b.priority);
    return g;
  }, [data, me]);
  const proposedByMe = liveTasks(data).filter(
    (x) => x.authorId === me && statusCategory(data, x.status) === 'proposed',
  );
  const total = Object.values(groups).reduce((a, l) => a + l.length, 0);
  const open = (id: string) => setQuery({ task: id });

  return (
    <div class="page">
      <h1>{t('nav.myTasks')}</h1>
      {total === 0 && <div class="empty">{t('my.empty')}</div>}
      <div class="my-groups">
        {(['overdue', 'today', 'week', 'later', 'nodate'] as const).map((k) =>
          groups[k]!.length ? (
            <section key={k} class={`my-group my-group--${k}`}>
              <h2>
                {t(`my.${k}`)} <span class="count">{groups[k]!.length}</span>
              </h2>
              <div class="my-group__list">
                {groups[k]!.map((x) => (
                  <TaskCard
                    key={x.id}
                    task={x}
                    assignee={data.team!.members[me]}
                    overdue={isOverdue(data, x, now)}
                    dueSoon={isDueSoon(data, x, now)}
                    blocked={isBlocked(data, x)}
                    draggable={false}
                    dragging={false}
                    onOpen={open}
                  />
                ))}
              </div>
            </section>
          ) : null,
        )}
        {proposedByMe.length > 0 && (
          <section class="my-group">
            <h2>
              {t('my.proposed')} <span class="count">{proposedByMe.length}</span>
            </h2>
            <div class="my-group__list">
              {proposedByMe.map((x) => (
                <TaskCard
                  key={x.id}
                  task={x}
                  assignee={undefined}
                  overdue={false}
                  dueSoon={false}
                  blocked={false}
                  draggable={false}
                  dragging={false}
                  onOpen={open}
                />
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
