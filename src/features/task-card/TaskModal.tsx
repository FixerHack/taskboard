// Повна картка задачі: усі поля моделі, чекліст, підзадачі, коментарі, посилання, час, історія.
import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useApp, useStore } from '../../app/context';
import { setQuery } from '../../app/router';
import { can } from '../../app/can';
import {
  assignDraft,
  commentDraft,
  createTaskDraft,
  moveDraft,
  updateDraft,
  createTaskForEachDrafts,
} from '../../app/actions';
import { assignableMembers, liveTasks, hasManyProjects } from '../../app/selectors';
import { fmtDateTime, fmtDuration, fromDateInput, toDateInput, PRIORITY_COLORS } from '../../app/format';
import { getTimer, startTimer, stopTimer } from '../../app/timer';
import { firstStatusOf, statusCategory } from '../../domain/defaults';
import { isLead } from '../../domain/permissions';
import { shortId } from '../../domain/ulid';
import type { AnyDraft } from '../../domain/undo';
import type { Priority, Recurrence, Task } from '../../domain/types';
import { t } from '../../i18n';
import { Modal } from '../../ui/Modal';
import { Markdown } from '../../ui/Markdown';
import { Avatar } from '../../ui/Avatar';
import { Icon } from '../../ui/Icon';

export function TaskModal({ taskId, focus }: { taskId: string; focus: string | null }) {
  const data = useApp((s) => s.data);
  const task = data.tasks[taskId];
  const close = () => setQuery({ task: null, focus: null });
  if (!task) {
    return (
      <Modal onClose={close} label={t('task.notFound')}>
        <div class="modal__head">
          <h2>{t('task.notFound')}</h2>
          <button class="icon-btn" onClick={close} aria-label={t('common.close')}>
            <Icon name="x" />
          </button>
        </div>
      </Modal>
    );
  }
  return (
    <Modal onClose={close} label={task.title} wide>
      <TaskBody task={task} focus={focus} onClose={close} />
    </Modal>
  );
}

function TaskBody({ task, focus, onClose }: { task: Task; focus: string | null; onClose: () => void }) {
  const store = useStore();
  const data = useApp((s) => s.data);
  const me = useApp((s) => s.me)!;
  const lead = isLead(data, me);
  const many = hasManyProjects(data);
  const team = data.team!;
  const members = assignableMembers(data);
  const ok = (d: AnyDraft) => can(data, me, d);
  const run = (d: AnyDraft | AnyDraft[]) => store.dispatch(d);
  /** «Всім»: ця задача лишається поточному (або першому) виконавцю, кожному іншому — копія. */
  const forEveryone = () => {
    const owner = task.assigneeId ?? members[0]?.userId;
    if (!owner) return;
    const others = members.map((m) => m.userId).filter((id) => id !== owner);
    if (!confirm(t('task.forEveryoneConfirm', { n: others.length }))) return;
    const copies = createTaskForEachDrafts(
      data,
      {
        projectId: task.projectId,
        title: task.title,
        descriptionMd: task.descriptionMd,
        status: task.status,
        priority: task.priority,
        labels: task.labels,
        dueAt: task.dueAt,
        estimate: task.estimate,
        sprintId: task.sprintId,
        checklist: task.checklist.map((c) => c.text),
      },
      others,
    );
    const applied = run(task.assigneeId ? copies : [assignDraft(task.id, owner), ...copies]);
    if (applied.length) store.toast(t('task.forEveryoneDone', { n: others.length + 1 }));
  };
  const canEdit = (patch: Parameters<typeof updateDraft>[1]) => ok(updateDraft(task.id, patch));
  const canTouch = ok({ type: 'task.checklist.add', entity: task.id, payload: { itemId: 'x', text: 'x' } });
  const proposed = statusCategory(data, task.status) === 'proposed';
  const assigneeRef = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    if (focus === 'assignee') assigneeRef.current?.focus();
  }, [focus]);

  const [title, setTitle] = useState(task.title);
  useEffect(() => setTitle(task.title), [task.title]);
  const saveTitle = () => {
    const v = title.trim();
    if (v && v !== task.title) run(updateDraft(task.id, { title: v }));
    else setTitle(task.title);
  };

  const subtasks = liveTasks(data).filter((x) => x.parentId === task.id);
  const parent = task.parentId ? data.tasks[task.parentId] : null;
  const author = team.members[task.authorId];

  return (
    <div class="task">
      <div class="modal__head">
        <span class="prio" style={{ background: PRIORITY_COLORS[task.priority] }} />
        <input
          class="task__title"
          value={title}
          aria-label={t('task.title')}
          readOnly={!canEdit({ title: 'x' })}
          onInput={(e) => setTitle((e.target as HTMLInputElement).value)}
          onBlur={saveTitle}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        />
        {ok({ type: 'task.delete', entity: task.id, payload: {} }) && !task.deleted && (
          <button
            class="icon-btn"
            title={t('action.delete')}
            aria-label={t('action.delete')}
            onClick={() => {
              if (confirm(t('task.confirmDelete'))) {
                run({ type: 'task.delete', entity: task.id, payload: {} });
                onClose();
              }
            }}
          >
            <Icon name="trash" />
          </button>
        )}
        <button class="icon-btn" onClick={onClose} aria-label={t('common.close')}>
          <Icon name="x" />
        </button>
      </div>
      {task.deleted && (
        <div class="banner banner--warn">
          {t('task.deleted')}
          {lead && (
            <button
              class="btn btn--sm"
              onClick={() => run({ type: 'task.restore', entity: task.id, payload: {} })}
            >
              {t('action.restore')}
            </button>
          )}
        </div>
      )}
      {proposed && (
        <div class="banner">
          {t('task.proposedBanner', { name: author?.name ?? task.authorId })}
          {lead && <ApproveButtons task={task} />}
        </div>
      )}
      <div class="task__grid">
        <div class="task__main">
          {parent && (
            <p class="muted small">
              {t('task.parent')}:{' '}
              <a href={`#${location.hash.slice(1).split('?')[0]}?task=${parent.id}`}>{parent.title}</a>
            </p>
          )}
          <Description task={task} editable={canEdit({ descriptionMd: 'x' })} />
          <Checklist task={task} editable={canTouch} />
          <section class="task__section">
            <h3>
              {t('task.subtasks')} <span class="muted">{subtasks.length}</span>
            </h3>
            <ul class="plain">
              {subtasks.map((st) => (
                <li key={st.id}>
                  <a
                    href={`#${location.hash.slice(1).split('?')[0]}?task=${st.id}`}
                    class={statusCategory(data, st.status) === 'done' ? 'strike' : ''}
                  >
                    {st.title}
                  </a>{' '}
                  <span class="muted small">
                    {team.settings.workflow.find((w) => w.id === st.status)?.name}
                  </span>
                </li>
              ))}
            </ul>
            <InlineAdd
              placeholder={t('task.addSubtask')}
              onAdd={(title) =>
                run(
                  createTaskDraft(data, {
                    projectId: task.projectId,
                    title,
                    status: firstStatusOf(data, 'todo') ?? task.status,
                    parentId: task.id,
                  }),
                )
              }
            />
          </section>
          <Links task={task} editable={canTouch} />
          <Comments task={task} />
          <History task={task} />
        </div>
        <aside class="task__side">
          <Field label={t('task.status')}>
            <select
              value={task.status}
              disabled={proposed && !lead}
              onChange={(e) => {
                const status = (e.target as HTMLSelectElement).value;
                const d = moveDraft(data, task, status, Number.MAX_SAFE_INTEGER);
                if (!ok(d)) {
                  store.toast(t('perm.cannotMove'), 'error');
                  (e.target as HTMLSelectElement).value = task.status;
                  return;
                }
                run(d);
              }}
            >
              {team.settings.workflow.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('task.assignee')}>
            {lead ? (
              <select
                ref={assigneeRef}
                value={task.assigneeId ?? ''}
                onChange={(e) => {
                  const sel = e.target as HTMLSelectElement;
                  if (sel.value !== '*') return void run(assignDraft(task.id, sel.value || null));
                  sel.value = task.assigneeId ?? '';
                  forEveryone();
                }}
              >
                <option value="">{t('task.unassigned')}</option>
                <option value="*">{t('task.forEveryone')}</option>
                {members.map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.name}
                  </option>
                ))}
              </select>
            ) : (
              <div class="row">
                {task.assigneeId ? (
                  <>
                    <Avatar member={team.members[task.assigneeId]} userId={task.assigneeId} />{' '}
                    {team.members[task.assigneeId]?.name ?? task.assigneeId}
                  </>
                ) : (
                  <span class="muted">{t('task.unassigned')}</span>
                )}
                {ok(assignDraft(task.id, me)) && (
                  <button class="btn btn--sm" onClick={() => run(assignDraft(task.id, me))}>
                    {t('task.takeIt')}
                  </button>
                )}
                {task.assigneeId === me && ok(assignDraft(task.id, null)) && (
                  <button class="btn btn--sm btn--ghost" onClick={() => run(assignDraft(task.id, null))}>
                    {t('task.giveUp')}
                  </button>
                )}
              </div>
            )}
          </Field>
          <Field label={t('task.priority')}>
            <select
              value={task.priority}
              disabled={!canEdit({ priority: 0 })}
              onChange={(e) =>
                run(
                  updateDraft(task.id, {
                    priority: Number((e.target as HTMLSelectElement).value) as Priority,
                  }),
                )
              }
            >
              {[0, 1, 2, 3].map((p) => (
                <option key={p} value={p}>
                  P{p} — {t(`priority.${p}`)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('task.due')}>
            <input
              type="date"
              value={toDateInput(task.dueAt)}
              disabled={!canEdit({ dueAt: null })}
              onChange={(e) =>
                run(updateDraft(task.id, { dueAt: fromDateInput((e.target as HTMLInputElement).value) }))
              }
            />
          </Field>
          <Field label={t('task.estimate')}>
            <EstimateInput
              task={task}
              disabled={!canEdit({ estimate: null })}
              onChange={(estimate) => run(updateDraft(task.id, { estimate }))}
            />
          </Field>
          <Field label={t('task.labels')}>
            <LabelsInput
              labels={task.labels}
              disabled={!canEdit({ labels: [] })}
              onChange={(labels) => run(updateDraft(task.id, { labels }))}
            />
          </Field>
          {many && (
            <Field label={t('task.project')}>
              <select
                value={task.projectId}
                disabled={!lead}
                onChange={(e) =>
                  run(updateDraft(task.id, { projectId: (e.target as HTMLSelectElement).value }))
                }
              >
                {Object.values(data.projects).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <Field label={t('task.sprint')}>
            <select
              value={task.sprintId ?? ''}
              disabled={!canEdit({ sprintId: null })}
              onChange={(e) =>
                run(updateDraft(task.id, { sprintId: (e.target as HTMLSelectElement).value || null }))
              }
            >
              <option value="">—</option>
              {Object.values(data.sprints)
                .filter(
                  (s) => s.projectId === task.projectId && (s.state !== 'closed' || s.id === task.sprintId),
                )
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
            </select>
          </Field>
          <Field label={t('task.blockedBy')}>
            <BlockedBy
              task={task}
              editable={canEdit({ blockedBy: [] })}
              onChange={(blockedBy) => run(updateDraft(task.id, { blockedBy }))}
            />
          </Field>
          <Field label={t('task.recurrence')}>
            <RecurrenceInput
              value={task.recurrence}
              disabled={!canEdit({ recurrence: null })}
              onChange={(recurrence) => run(updateDraft(task.id, { recurrence }))}
            />
          </Field>
          <label class="check">
            <input
              type="checkbox"
              checked={task.milestone}
              disabled={!canEdit({ milestone: true })}
              onChange={(e) =>
                run(updateDraft(task.id, { milestone: (e.target as HTMLInputElement).checked }))
              }
            />
            {t('task.milestone')}
          </label>
          <TimeTracking task={task} />
          <p class="muted small">
            {t('task.createdBy', { name: author?.name ?? task.authorId })} · {fmtDateTime(task.createdAt)}
          </p>
        </aside>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ComponentChildren }) {
  return (
    <label class="field">
      <span class="field__label">{label}</span>
      {children}
    </label>
  );
}

function ApproveButtons({ task }: { task: Task }) {
  const store = useStore();
  const data = useApp((s) => s.data);
  const targets = data.team!.settings.workflow.filter(
    (w) => w.category === 'backlog' || w.category === 'todo',
  );
  return (
    <span class="row">
      {targets.map((w) => (
        <button
          key={w.id}
          class="btn btn--sm btn--primary"
          onClick={() => store.dispatch({ type: 'task.approve', entity: task.id, payload: { status: w.id } })}
        >
          {t('task.approveTo', { status: w.name })}
        </button>
      ))}
      <button
        class="btn btn--sm btn--danger"
        onClick={() => store.dispatch({ type: 'task.delete', entity: task.id, payload: {} })}
      >
        {t('task.reject')}
      </button>
    </span>
  );
}

function Description({ task, editable }: { task: Task; editable: boolean }) {
  const store = useStore();
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState(task.descriptionMd);
  useEffect(() => setV(task.descriptionMd), [task.descriptionMd]);
  return (
    <section class="task__section">
      <h3>
        {t('task.description')}
        {editable && !editing && (
          <button class="btn btn--sm btn--ghost" onClick={() => setEditing(true)}>
            {t('action.edit')}
          </button>
        )}
      </h3>
      {editing ? (
        <div>
          <textarea
            class="textarea"
            rows={8}
            autofocus
            value={v}
            aria-label={t('task.description')}
            onInput={(e) => setV((e.target as HTMLTextAreaElement).value)}
          />
          <div class="row">
            <button
              class="btn btn--primary btn--sm"
              onClick={() => {
                if (v !== task.descriptionMd) store.dispatch(updateDraft(task.id, { descriptionMd: v }));
                setEditing(false);
              }}
            >
              {t('action.save')}
            </button>
            <button
              class="btn btn--sm btn--ghost"
              onClick={() => {
                setV(task.descriptionMd);
                setEditing(false);
              }}
            >
              {t('action.cancel')}
            </button>
            <span class="muted small">Markdown</span>
          </div>
        </div>
      ) : task.descriptionMd ? (
        <Markdown text={task.descriptionMd} />
      ) : (
        <p class="muted">{t('task.noDescription')}</p>
      )}
    </section>
  );
}

function Checklist({ task, editable }: { task: Task; editable: boolean }) {
  const store = useStore();
  const done = task.checklist.filter((c) => c.done).length;
  return (
    <section class="task__section">
      <h3>
        {t('task.checklist')}{' '}
        {task.checklist.length > 0 && (
          <span class="muted">
            {done}/{task.checklist.length}
          </span>
        )}
      </h3>
      {task.checklist.length > 0 && <progress max={task.checklist.length} value={done} class="progress" />}
      <ul class="plain checklist">
        {task.checklist.map((c) => (
          <li key={c.id}>
            <label class="check">
              <input
                type="checkbox"
                checked={c.done}
                disabled={!editable}
                onChange={(e) =>
                  store.dispatch({
                    type: 'task.checklist.toggle',
                    entity: task.id,
                    payload: { itemId: c.id, done: (e.target as HTMLInputElement).checked },
                  })
                }
              />
              <span class={c.done ? 'strike' : ''}>{c.text}</span>
            </label>
            {editable && (
              <button
                class="icon-btn icon-btn--sm"
                aria-label={t('action.delete')}
                onClick={() =>
                  store.dispatch({
                    type: 'task.checklist.remove',
                    entity: task.id,
                    payload: { itemId: c.id },
                  })
                }
              >
                <Icon name="x" size={12} />
              </button>
            )}
          </li>
        ))}
      </ul>
      {editable && (
        <InlineAdd
          placeholder={t('task.addChecklistItem')}
          onAdd={(text) =>
            store.dispatch({
              type: 'task.checklist.add',
              entity: task.id,
              payload: { itemId: shortId(), text },
            })
          }
        />
      )}
    </section>
  );
}

function Links({ task, editable }: { task: Task; editable: boolean }) {
  const store = useStore();
  const [url, setUrl] = useState('');
  return (
    <section class="task__section">
      <h3>{t('task.links')}</h3>
      <ul class="plain">
        {task.links.map((l) => (
          <li key={l.id} class="row">
            <Icon name="link" size={14} />
            <a href={l.url} target="_blank" rel="noopener noreferrer">
              {l.title || l.url}
            </a>
            {editable && (
              <button
                class="icon-btn icon-btn--sm"
                aria-label={t('action.delete')}
                onClick={() =>
                  store.dispatch({ type: 'task.link.remove', entity: task.id, payload: { linkId: l.id } })
                }
              >
                <Icon name="x" size={12} />
              </button>
            )}
          </li>
        ))}
      </ul>
      {editable && (
        <form
          class="row"
          onSubmit={(e) => {
            e.preventDefault();
            const u = url.trim();
            if (!/^https?:\/\//i.test(u)) {
              store.toast(t('task.badUrl'), 'error');
              return;
            }
            let title = u;
            try {
              const p = new URL(u);
              title = p.hostname + p.pathname.replace(/\/$/, '');
            } catch {
              /* залишаємо url */
            }
            store.dispatch({
              type: 'task.link.add',
              entity: task.id,
              payload: { id: shortId(), url: u, title: title.slice(0, 300) },
            });
            setUrl('');
          }}
        >
          <input
            type="url"
            placeholder="https://…"
            value={url}
            aria-label={t('task.addLink')}
            onInput={(e) => setUrl((e.target as HTMLInputElement).value)}
          />
          <button class="btn btn--sm">{t('action.add')}</button>
        </form>
      )}
    </section>
  );
}

function Comments({ task }: { task: Task }) {
  const store = useStore();
  const data = useApp((s) => s.data);
  const me = useApp((s) => s.me)!;
  const [v, setV] = useState('');
  const canComment = can(data, me, commentDraft(task.id, 'x'));
  const members = Object.values(data.team!.members).filter((m) => m.active);
  const mention = v.match(/@([a-z0-9._-]*)$/i);
  const suggestions = mention
    ? members
        .filter(
          (m) =>
            m.userId.startsWith(mention[1]!.toLowerCase()) ||
            m.name.toLowerCase().startsWith(mention[1]!.toLowerCase()),
        )
        .slice(0, 5)
    : [];
  const submit = () => {
    const text = v.trim();
    if (!text) return;
    store.dispatch(commentDraft(task.id, text));
    setV('');
  };
  return (
    <section class="task__section">
      <h3>{t('task.comments')}</h3>
      <ul class="plain comments">
        {task.comments.map((c) => (
          <li key={c.id} class="comment">
            <Avatar member={data.team!.members[c.authorId]} userId={c.authorId} size={24} />
            <div class="comment__body">
              <div class="small">
                <strong>{data.team!.members[c.authorId]?.name ?? c.authorId}</strong>{' '}
                <span class="muted">{fmtDateTime(c.ts)}</span>
                {!c.deleted &&
                  can(data, me, {
                    type: 'task.comment.delete',
                    entity: task.id,
                    payload: { commentId: c.id },
                  }) && (
                    <button
                      class="btn btn--link small"
                      onClick={() =>
                        store.dispatch({
                          type: 'task.comment.delete',
                          entity: task.id,
                          payload: { commentId: c.id },
                        })
                      }
                    >
                      {t('action.delete')}
                    </button>
                  )}
              </div>
              {c.deleted ? <p class="muted small">{t('task.commentDeleted')}</p> : <Markdown text={c.text} />}
            </div>
          </li>
        ))}
      </ul>
      {canComment && (
        <div class="comment-form">
          <textarea
            class="textarea"
            rows={2}
            value={v}
            placeholder={t('task.commentPlaceholder')}
            aria-label={t('task.addComment')}
            onInput={(e) => setV((e.target as HTMLTextAreaElement).value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit();
            }}
          />
          {suggestions.length > 0 && (
            <div class="mentions" role="listbox" aria-label={t('task.mention')}>
              {suggestions.map((m) => (
                <button
                  key={m.userId}
                  role="option"
                  class="btn btn--sm btn--ghost"
                  onClick={() => setV(v.replace(/@[a-z0-9._-]*$/i, `@${m.userId} `))}
                >
                  <Avatar member={m} size={18} /> {m.name} <span class="muted">@{m.userId}</span>
                </button>
              ))}
            </div>
          )}
          <button class="btn btn--primary btn--sm" onClick={submit} disabled={!v.trim()}>
            {t('task.addComment')}
          </button>
        </div>
      )}
    </section>
  );
}

function History({ task }: { task: Task }) {
  const store = useStore();
  const data = useApp((s) => s.data);
  const [open, setOpen] = useState(false);
  const events = useMemo(
    () => (open ? store.allEvents().filter((e) => e.entity === task.id) : []),
    [open, data],
  );
  const rejected = new Set(data.rejected.map((r) => r.eventId));
  return (
    <section class="task__section">
      <button class="btn btn--ghost btn--sm" onClick={() => setOpen(!open)} aria-expanded={open}>
        {t('task.history')} {open ? '▾' : '▸'}
      </button>
      {open && (
        <ol class="history">
          {events.map((e) => (
            <li key={e.id} class={rejected.has(e.id) ? 'rejected' : ''}>
              <span class="muted small">{fmtDateTime(e.ts)}</span>{' '}
              <strong>{data.team!.members[e.actor]?.name ?? e.actor}</strong> — {t(`event.${e.type}`)}{' '}
              {describe(e.payload, data.team!.settings.workflow)}
              {rejected.has(e.id) && <span class="badge badge--danger">{t('event.rejected')}</span>}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function describe(p: unknown, wf: { id: string; name: string }[]): string {
  const o = p as Record<string, unknown>;
  if (typeof o.status === 'string') return '→ ' + (wf.find((w) => w.id === o.status)?.name ?? o.status);
  if ('assigneeId' in o && Object.keys(o).length === 1) return '→ ' + (o.assigneeId ?? '—');
  const keys = Object.keys(o).filter((k) => !['commentId', 'itemId', 'id', 'order'].includes(k));
  return keys.length ? `(${keys.join(', ')})` : '';
}

function InlineAdd({ placeholder, onAdd }: { placeholder: string; onAdd: (text: string) => void }) {
  const [v, setV] = useState('');
  return (
    <form
      class="row"
      onSubmit={(e) => {
        e.preventDefault();
        if (v.trim()) onAdd(v.trim());
        setV('');
      }}
    >
      <input
        value={v}
        placeholder={placeholder}
        aria-label={placeholder}
        onInput={(e) => setV((e.target as HTMLInputElement).value)}
      />
      <button class="btn btn--sm" disabled={!v.trim()}>
        {t('action.add')}
      </button>
    </form>
  );
}

export function EstimateInput({
  task,
  disabled,
  onChange,
}: {
  task: Pick<Task, 'estimate'>;
  disabled: boolean;
  onChange: (e: Task['estimate']) => void;
}) {
  const [v, setV] = useState(task.estimate ? String(task.estimate.value) : '');
  useEffect(() => setV(task.estimate ? String(task.estimate.value) : ''), [task.estimate?.value]);
  const unit = task.estimate?.unit ?? 'h';
  const commit = (value: string, u: 'h' | 'pt') => {
    const n = Number(value.replace(',', '.'));
    if (value.trim() === '') onChange(null);
    else if (Number.isFinite(n) && n >= 0 && n <= 10000) onChange({ unit: u, value: n });
  };
  return (
    <div class="row">
      <input
        type="number"
        min="0"
        step="0.5"
        value={v}
        disabled={disabled}
        aria-label={t('task.estimate')}
        onInput={(e) => setV((e.target as HTMLInputElement).value)}
        onBlur={() => commit(v, unit)}
        style={{ width: '5rem' }}
      />
      <select
        value={unit}
        disabled={disabled}
        aria-label={t('task.estimateUnit')}
        onChange={(e) => commit(v || '0', (e.target as HTMLSelectElement).value as 'h' | 'pt')}
      >
        <option value="h">{t('unit.hours')}</option>
        <option value="pt">{t('unit.points')}</option>
      </select>
    </div>
  );
}

export function LabelsInput({
  labels,
  disabled,
  onChange,
}: {
  labels: string[];
  disabled: boolean;
  onChange: (l: string[]) => void;
}) {
  const [v, setV] = useState(labels.join(', '));
  useEffect(() => setV(labels.join(', ')), [labels.join(',')]);
  return (
    <input
      value={v}
      disabled={disabled}
      placeholder="bug, frontend"
      aria-label={t('task.labels')}
      onInput={(e) => setV((e.target as HTMLInputElement).value)}
      onBlur={() => {
        const next = [
          ...new Set(
            v
              .split(',')
              .map((x) => x.trim().toLowerCase())
              .filter(Boolean),
          ),
        ]
          .slice(0, 20)
          .map((x) => x.slice(0, 40));
        if (next.join(',') !== labels.join(',')) onChange(next);
      }}
    />
  );
}

function BlockedBy({
  task,
  editable,
  onChange,
}: {
  task: Task;
  editable: boolean;
  onChange: (ids: string[]) => void;
}) {
  const data = useApp((s) => s.data);
  const [q, setQ] = useState('');
  const candidates = q
    ? liveTasks(data)
        .filter(
          (x) =>
            x.id !== task.id &&
            !task.blockedBy.includes(x.id) &&
            x.title.toLowerCase().includes(q.toLowerCase()),
        )
        .slice(0, 6)
    : [];
  return (
    <div>
      <ul class="plain">
        {task.blockedBy.map((id) => {
          const b = data.tasks[id];
          const done = b && statusCategory(data, b.status) === 'done';
          return (
            <li key={id} class="row small">
              <Icon name={done ? 'check' : 'lock'} size={12} />
              <a href={`#${location.hash.slice(1).split('?')[0]}?task=${id}`} class={done ? 'strike' : ''}>
                {b?.title ?? id}
              </a>
              {editable && (
                <button
                  class="icon-btn icon-btn--sm"
                  aria-label={t('action.delete')}
                  onClick={() => onChange(task.blockedBy.filter((x) => x !== id))}
                >
                  <Icon name="x" size={12} />
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {editable && (
        <>
          <input
            value={q}
            placeholder={t('task.searchBlocker')}
            aria-label={t('task.blockedBy')}
            onInput={(e) => setQ((e.target as HTMLInputElement).value)}
          />
          {candidates.map((c) => (
            <button
              key={c.id}
              class="btn btn--sm btn--ghost block"
              onClick={() => {
                onChange([...task.blockedBy, c.id]);
                setQ('');
              }}
            >
              + {c.title}
            </button>
          ))}
        </>
      )}
    </div>
  );
}

function RecurrenceInput({
  value,
  disabled,
  onChange,
}: {
  value: Recurrence;
  disabled: boolean;
  onChange: (r: Recurrence) => void;
}) {
  return (
    <select
      value={value ? `${value.every}:${value.interval}` : ''}
      disabled={disabled}
      onChange={(e) => {
        const v = (e.target as HTMLSelectElement).value;
        if (!v) onChange(null);
        else {
          const [every, interval] = v.split(':');
          onChange({ every: every as 'day', interval: Number(interval) });
        }
      }}
    >
      <option value="">{t('recurrence.none')}</option>
      <option value="day:1">{t('recurrence.daily')}</option>
      <option value="week:1">{t('recurrence.weekly')}</option>
      <option value="week:2">{t('recurrence.biweekly')}</option>
      <option value="month:1">{t('recurrence.monthly')}</option>
    </select>
  );
}

function TimeTracking({ task }: { task: Task }) {
  const store = useStore();
  const data = useApp((s) => s.data);
  const me = useApp((s) => s.me)!;
  const [timer, setTimer] = useState(getTimer());
  const [, tick] = useState(0);
  const [manual, setManual] = useState('');
  const allowed = can(data, me, { type: 'time.log', entity: task.id, payload: { ms: 1 } });
  const running = timer?.taskId === task.id;
  useEffect(() => {
    if (!running) return;
    const i = setInterval(() => tick((x) => x + 1), 1000);
    return () => clearInterval(i);
  }, [running]);
  const log = (ms: number) => {
    if (ms < 1000) return;
    // Події time.log обмежені 24 год — довгі сесії ділимо
    const drafts: AnyDraft[] = [];
    for (let rest = ms; rest > 0; rest -= 24 * 3600_000)
      drafts.push({ type: 'time.log', entity: task.id, payload: { ms: Math.min(rest, 24 * 3600_000) } });
    store.dispatch(drafts);
  };
  return (
    <div class="field">
      <span class="field__label">{t('time.title')}</span>
      <div class="row">
        <strong>{fmtDuration(task.timeSpentMs + (running ? Date.now() - timer!.startedAt : 0))}</strong>
        {task.estimate?.unit === 'h' && (
          <span class="muted small">
            / {task.estimate.value}
            {t('unit.h')}
          </span>
        )}
      </div>
      {allowed && (
        <>
          <div class="row">
            {running ? (
              <button
                class="btn btn--sm btn--danger"
                onClick={() => {
                  const tm = stopTimer();
                  setTimer(null);
                  if (tm) log(Date.now() - tm.startedAt);
                }}
              >
                <Icon name="stop" size={12} /> {t('time.stop')}
              </button>
            ) : (
              <button
                class="btn btn--sm"
                onClick={() => {
                  const prev = stopTimer();
                  if (prev && prev.taskId !== task.id) {
                    store.dispatch({
                      type: 'time.log',
                      entity: prev.taskId,
                      payload: { ms: Math.min(Date.now() - prev.startedAt, 24 * 3600_000) },
                    });
                  }
                  startTimer(task.id);
                  setTimer(getTimer());
                }}
              >
                <Icon name="play" size={12} /> {t('time.start')}
              </button>
            )}
          </div>
          <form
            class="row"
            onSubmit={(e) => {
              e.preventDefault();
              const m = Number(manual.replace(',', '.'));
              if (m > 0) log(Math.round(m * 60_000));
              setManual('');
            }}
          >
            <input
              type="number"
              min="1"
              placeholder={t('time.minutes')}
              value={manual}
              aria-label={t('time.manual')}
              onInput={(e) => setManual((e.target as HTMLInputElement).value)}
              style={{ width: '6rem' }}
            />
            <button class="btn btn--sm">{t('time.log')}</button>
          </form>
        </>
      )}
    </div>
  );
}
