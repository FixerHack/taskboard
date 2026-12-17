// Канбан-дошка: колонки = статуси workflow, drag&drop на Pointer Events.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useApp, useStore } from '../../app/context';
import { setQuery, type Route } from '../../app/router';
import { filterTasks, isDueSoon, isOverdue, queryFromParams } from '../../app/selectors';
import { createTaskDraft } from '../../app/actions';
import { estimateHours, statusCategory } from '../../domain/defaults';
import { keyBetween } from '../../domain/fractional-index';
import { canCreateTasks, isLead } from '../../domain/permissions';
import type { State, Task, WorkflowStatus } from '../../domain/types';
import { fmtHours } from '../../app/format';
import { t } from '../../i18n';
import { Icon } from '../../ui/Icon';
import { TaskCard } from './TaskCard';

const PAGE = 50;
const DRAG_THRESHOLD = 5;

interface DragState {
  task: Task;
  pointerId: number;
  startX: number;
  startY: number;
  offsetX: number;
  offsetY: number;
  started: boolean;
  ghost: HTMLElement | null;
  source: HTMLElement;
  over: { status: string; index: number } | null;
}

export function isBlocked(s: State, task: Task): boolean {
  return task.blockedBy.some((id) => {
    const b = s.tasks[id];
    return b && !b.deleted && statusCategory(s, b.status) !== 'done';
  });
}

function loadCollapsed(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem('collapsedCols') ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

export function Board({ projectId, route }: { projectId: string; route: Route }) {
  const store = useStore();
  const data = useApp((s) => s.data);
  const me = useApp((s) => s.me)!;
  const lead = isLead(data, me);
  const canCreate = canCreateTasks(data, me);
  const query = useMemo(() => queryFromParams(route.query), [route.query.toString()]);
  const tasks = useMemo(() => filterTasks(data, { ...query, projectId }), [data, query, projectId]);
  const workflow = data.team!.settings.workflow;
  const [collapsed, setCollapsed] = useState(loadCollapsed);
  const [over, setOver] = useState<{ status: string; index: number } | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const drag = useRef<DragState | null>(null);
  const justDragged = useRef(false);
  const boardRef = useRef<HTMLDivElement>(null);
  const now = Date.now();

  const byStatus = useMemo(() => {
    const m: Record<string, Task[]> = {};
    for (const s of workflow) m[s.id] = [];
    for (const task of tasks) m[task.status]?.push(task);
    return m;
  }, [tasks, workflow]);

  const columns = workflow.filter((s) => s.category !== 'proposed' || (byStatus[s.id]?.length ?? 0) > 0);

  const toggleCollapse = (id: string) => {
    const next = new Set(collapsed);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    localStorage.setItem('collapsedCols', JSON.stringify([...next]));
    setCollapsed(next);
  };

  // --- Drag & drop ---
  const computeOver = (x: number, y: number): { status: string; index: number } | null => {
    const el = document.elementFromPoint(x, y) as HTMLElement | null;
    const col = el?.closest<HTMLElement>('[data-col]');
    if (!col) return null;
    const status = col.dataset.col!;
    const cards = [...col.querySelectorAll<HTMLElement>('[data-card]')].filter(
      (c) => c.dataset.card !== drag.current?.task.id,
    );
    let index = 0;
    for (const c of cards) {
      const r = c.getBoundingClientRect();
      if (y > r.top + r.height / 2) index++;
    }
    return { status, index };
  };

  const onMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointerId) return;
    if (!d.started) {
      if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < DRAG_THRESHOLD) return;
      d.started = true;
      const rect = d.source.getBoundingClientRect();
      const ghost = d.source.cloneNode(true) as HTMLElement;
      ghost.classList.add('card--ghost');
      ghost.style.width = `${rect.width}px`;
      document.body.appendChild(ghost);
      d.ghost = ghost;
      d.offsetX = d.startX - rect.left;
      d.offsetY = d.startY - rect.top;
      setDragId(d.task.id);
      document.body.classList.add('is-dragging');
    }
    e.preventDefault();
    d.ghost!.style.transform = `translate(${e.clientX - d.offsetX}px, ${e.clientY - d.offsetY}px) rotate(2deg)`;
    // Автопрокрутка дошки біля країв
    const b = boardRef.current;
    if (b) {
      const r = b.getBoundingClientRect();
      if (e.clientX < r.left + 48) b.scrollLeft -= 16;
      else if (e.clientX > r.right - 48) b.scrollLeft += 16;
    }
    const o = computeOver(e.clientX, e.clientY);
    if (o?.status !== d.over?.status || o?.index !== d.over?.index) {
      d.over = o;
      setOver(o);
    }
  };

  const finish = (e: PointerEvent, cancel: boolean) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointerId) return;
    detach();
    drag.current = null;
    if (!d.started) return;
    justDragged.current = true;
    setTimeout(() => (justDragged.current = false), 0);
    d.ghost?.remove();
    document.body.classList.remove('is-dragging');
    setDragId(null);
    setOver(null);
    if (cancel || !d.over) return;
    drop(d.task, d.over.status, d.over.index);
  };
  // Стабільні обгортки: слухачі window завжди викликають актуальні замикання.
  const latest = useRef({ onMove, finish });
  latest.current = { onMove, finish };
  const stable = useMemo(
    () => ({
      move: (e: PointerEvent) => latest.current.onMove(e),
      up: (e: PointerEvent) => latest.current.finish(e, false),
      cancel: (e: PointerEvent) => latest.current.finish(e, true),
    }),
    [],
  );
  const detach = () => {
    window.removeEventListener('pointermove', stable.move);
    window.removeEventListener('pointerup', stable.up);
    window.removeEventListener('pointercancel', stable.cancel);
  };

  const onPointerDown = (e: PointerEvent, task: Task) => {
    if (e.button !== 0 || drag.current) return;
    if ((e.target as HTMLElement).closest('button, a, input')) return;
    drag.current = {
      task,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      offsetX: 0,
      offsetY: 0,
      started: false,
      ghost: null,
      source: e.currentTarget as HTMLElement,
      over: null,
    };
    window.addEventListener('pointermove', stable.move, { passive: false });
    window.addEventListener('pointerup', stable.up);
    window.addEventListener('pointercancel', stable.cancel);
  };

  useEffect(
    () => () => {
      drag.current?.ghost?.remove();
      document.body.classList.remove('is-dragging');
      detach();
    },
    [],
  );

  /** Порядок рахуємо від видимих сусідів — фільтри не ламають позицію. */
  const drop = (task: Task, status: string, index: number) => {
    const col = byStatus[status] ?? [];
    if (task.status === status && col.findIndex((x) => x.id === task.id) === index) return; // позиція не змінилась
    const list = col.filter((x) => x.id !== task.id);
    const before = list[index - 1]?.order ?? null;
    const after = list[index]?.order ?? null;
    store.dispatch({
      type: 'task.move',
      entity: task.id,
      payload: { status, order: keyBetween(before, after) },
    });
  };

  const open = (id: string) => {
    if (justDragged.current) return;
    setQuery({ task: id });
  };

  return (
    <div class="board" ref={boardRef}>
      {columns.map((col) => (
        <Column
          key={col.id}
          col={col}
          tasks={byStatus[col.id] ?? []}
          data={data}
          me={me}
          lead={lead}
          canCreate={canCreate}
          now={now}
          projectId={projectId}
          collapsed={collapsed.has(col.id)}
          onToggle={() => toggleCollapse(col.id)}
          over={over?.status === col.id ? over.index : null}
          dragId={dragId}
          onPointerDown={onPointerDown}
          onOpen={open}
        />
      ))}
    </div>
  );
}

interface ColumnProps {
  col: WorkflowStatus;
  tasks: Task[];
  data: State;
  me: string;
  lead: boolean;
  canCreate: boolean;
  now: number;
  projectId: string;
  collapsed: boolean;
  onToggle: () => void;
  over: number | null;
  dragId: string | null;
  onPointerDown: (e: PointerEvent, task: Task) => void;
  onOpen: (id: string) => void;
}

function Column({
  col,
  tasks,
  data,
  me,
  lead,
  canCreate,
  now,
  projectId,
  collapsed,
  onToggle,
  over,
  dragId,
  onPointerDown,
  onOpen,
}: ColumnProps) {
  const store = useStore();
  const [limit, setLimit] = useState(PAGE);
  const [adding, setAdding] = useState(false);
  const sentinel = useRef<HTMLDivElement>(null);
  const hours = tasks.reduce((a, x) => a + estimateHours(data, x), 0);
  const overWip = col.wipLimit !== undefined && col.wipLimit > 0 && tasks.length > col.wipLimit;

  // Поступовий рендер довгих колонок (легка віртуалізація)
  useEffect(() => {
    const el = sentinel.current;
    if (!el || tasks.length <= limit) return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((x) => x.isIntersecting)) setLimit((l) => l + PAGE);
    });
    io.observe(el);
    return () => io.disconnect();
  }, [tasks.length, limit]);

  if (collapsed) {
    return (
      <section class="column column--collapsed" data-col={col.id} aria-label={col.name}>
        <button
          class="column__collapsed-btn"
          onClick={onToggle}
          aria-expanded="false"
          title={t('board.expand')}
        >
          <span>{col.name}</span> <span class="count">{tasks.length}</span>
        </button>
      </section>
    );
  }

  const visible = tasks.slice(0, limit);
  const indicator = <div class="drop-indicator" aria-hidden="true" />;
  return (
    <section class={`column ${over !== null ? 'column--over' : ''}`} data-col={col.id} aria-label={col.name}>
      <header class="column__head">
        <button class="column__name" onClick={onToggle} aria-expanded="true" title={t('board.collapse')}>
          {col.name}
        </button>
        <span
          class={`count ${overWip ? 'count--over' : ''}`}
          title={col.wipLimit ? t('board.wip', { n: col.wipLimit }) : undefined}
        >
          {tasks.length}
          {col.wipLimit ? `/${col.wipLimit}` : ''}
        </span>
        {hours > 0 && <span class="muted small">{fmtHours(hours)}</span>}
      </header>
      <div class="column__body">
        {visible.map((task, i) => (
          <div key={task.id}>
            {over === i && dragId !== task.id && indicator}
            <TaskCard
              task={task}
              assignee={task.assigneeId ? data.team!.members[task.assigneeId] : undefined}
              overdue={isOverdue(data, task, now)}
              dueSoon={isDueSoon(data, task, now)}
              blocked={isBlocked(data, task)}
              draggable={lead || task.assigneeId === me}
              dragging={dragId === task.id}
              onPointerDown={lead || task.assigneeId === me ? onPointerDown : undefined}
              onOpen={onOpen}
            />
          </div>
        ))}
        {over !== null && over >= visible.filter((x) => x.id !== dragId).length && indicator}
        {tasks.length > limit && (
          <div ref={sentinel} class="muted small center">
            {t('board.more', { n: tasks.length - limit })}
          </div>
        )}
        {tasks.length === 0 && over === null && <div class="column__empty">{t('board.emptyColumn')}</div>}
      </div>
      {col.category !== 'proposed' &&
        canCreate &&
        (adding ? (
          <QuickAdd
            onSubmit={(title) => {
              store.dispatch(createTaskDraft(data, { projectId, title, status: col.id }));
              if (!lead) store.toast(t('task.proposedHint'));
            }}
            onClose={() => setAdding(false)}
          />
        ) : (
          <button class="column__add" onClick={() => setAdding(true)}>
            <Icon name="plus" size={14} /> {t('board.addCard')}
          </button>
        ))}
    </section>
  );
}

function QuickAdd({ onSubmit, onClose }: { onSubmit: (title: string) => void; onClose: () => void }) {
  const [v, setV] = useState('');
  return (
    <form
      class="quick-add"
      onSubmit={(e) => {
        e.preventDefault();
        const title = v.trim();
        if (title) onSubmit(title);
        setV('');
      }}
    >
      <textarea
        autofocus
        rows={2}
        value={v}
        aria-label={t('task.title')}
        placeholder={t('board.quickAddPlaceholder')}
        onInput={(e) => setV((e.target as HTMLTextAreaElement).value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            (e.currentTarget.form as HTMLFormElement).requestSubmit();
          }
          if (e.key === 'Escape') onClose();
        }}
        onBlur={() => !v.trim() && onClose()}
      />
    </form>
  );
}
