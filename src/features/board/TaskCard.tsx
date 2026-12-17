import { Component } from 'preact';
import type { Member, Task } from '../../domain/types';
import { Avatar } from '../../ui/Avatar';
import { Icon } from '../../ui/Icon';
import { fmtDate, PRIORITY_COLORS } from '../../app/format';
import { t } from '../../i18n';

export interface CardProps {
  task: Task;
  assignee: Member | undefined;
  overdue: boolean;
  dueSoon: boolean;
  blocked: boolean;
  draggable: boolean;
  dragging: boolean;
  onPointerDown?: (e: PointerEvent, task: Task) => void;
  onOpen: (id: string) => void;
}

/** Картка з shouldComponentUpdate: перерендер лише при зміні задачі або її оточення. */
export class TaskCard extends Component<CardProps> {
  shouldComponentUpdate(n: CardProps): boolean {
    const p = this.props;
    return (
      n.task !== p.task ||
      n.assignee !== p.assignee ||
      n.overdue !== p.overdue ||
      n.dueSoon !== p.dueSoon ||
      n.blocked !== p.blocked ||
      n.draggable !== p.draggable ||
      n.dragging !== p.dragging
    );
  }

  render({
    task,
    assignee,
    overdue,
    dueSoon,
    blocked,
    draggable,
    dragging,
    onPointerDown,
    onOpen,
  }: CardProps) {
    const done = task.checklist.filter((c) => c.done).length;
    const comments = task.comments.filter((c) => !c.deleted).length;
    return (
      <div
        class={`card ${dragging ? 'card--dragging' : ''} ${draggable ? 'card--draggable' : ''}`}
        data-card={task.id}
        data-task={task.id}
        tabIndex={0}
        role="button"
        aria-label={task.title}
        onPointerDown={onPointerDown ? (e) => onPointerDown(e, task) : undefined}
        onClick={() => onOpen(task.id)}
      >
        <div class="card__top">
          <span
            class="prio"
            style={{ background: PRIORITY_COLORS[task.priority] }}
            title={`P${task.priority}`}
            aria-label={`P${task.priority}`}
          />
          <span class="card__title">{task.title}</span>
        </div>
        {(task.labels.length > 0 || task.milestone) && (
          <div class="card__labels">
            {task.milestone && (
              <span class="label label--milestone">
                <Icon name="flag" size={11} /> {t('task.milestone')}
              </span>
            )}
            {task.labels.map((l) => (
              <span key={l} class="label">
                {l}
              </span>
            ))}
          </div>
        )}
        <div class="card__meta">
          {blocked && (
            <span class="meta meta--blocked" title={t('task.blocked')}>
              <Icon name="lock" size={12} />
            </span>
          )}
          {task.dueAt !== null && (
            <span
              class={`meta ${overdue ? 'meta--overdue' : dueSoon ? 'meta--soon' : ''}`}
              title={overdue ? t('task.overdue') : dueSoon ? t('task.dueSoon') : t('task.due')}
            >
              <Icon name="calendar" size={12} /> {fmtDate(task.dueAt)}
            </span>
          )}
          {task.checklist.length > 0 && (
            <span class={`meta ${done === task.checklist.length ? 'meta--ok' : ''}`}>
              <Icon name="check" size={12} /> {done}/{task.checklist.length}
            </span>
          )}
          {comments > 0 && <span class="meta">💬 {comments}</span>}
          {task.estimate && (
            <span class="meta">
              {task.estimate.value}
              {task.estimate.unit === 'h' ? t('unit.h') : t('unit.pt')}
            </span>
          )}
          <span class="card__spacer" />
          {task.assigneeId && <Avatar member={assignee} userId={task.assigneeId} size={22} />}
        </div>
      </div>
    );
  }
}
