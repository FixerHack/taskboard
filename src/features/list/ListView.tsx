// List/Table: сортування, групування, фільтри, віртуалізація, bulk-дії для Lead.
import { useMemo, useState } from 'preact/hooks';
import { useApp, useStore } from '../../app/context';
import { setQuery, type Route } from '../../app/router';
import { assignDraft, moveDraft, updateDraft } from '../../app/actions';
import {
  assignableMembers,
  filterTasks,
  isOverdue,
  queryFromParams,
  hasManyProjects,
} from '../../app/selectors';
import { fmtDate, fromDateInput, PRIORITY_COLORS } from '../../app/format';
import { estimateHours } from '../../domain/defaults';
import { isLead } from '../../domain/permissions';
import type { AnyDraft } from '../../domain/undo';
import type { State, Task } from '../../domain/types';
import { t } from '../../i18n';
import { Avatar } from '../../ui/Avatar';
import { VirtualList } from '../../ui/VirtualList';

type SortKey = 'title' | 'status' | 'assignee' | 'priority' | 'due' | 'estimate' | 'created';
type GroupKey = 'none' | 'status' | 'assignee' | 'priority' | 'project';
const ROW = 40;

function sortValue(s: State, task: Task, key: SortKey): string | number {
  switch (key) {
    case 'title':
      return task.title.toLowerCase();
    case 'status':
      return s.team!.settings.workflow.findIndex((w) => w.id === task.status);
    case 'assignee':
      return task.assigneeId
        ? (s.team!.members[task.assigneeId]?.name ?? task.assigneeId).toLowerCase()
        : '￿';
    case 'priority':
      return task.priority;
    case 'due':
      return task.dueAt ?? Number.MAX_SAFE_INTEGER;
    case 'estimate':
      return estimateHours(s, task);
    case 'created':
      return task.createdAt;
  }
}

function groupLabel(s: State, task: Task, key: GroupKey): string {
  switch (key) {
    case 'status':
      return s.team!.settings.workflow.find((w) => w.id === task.status)?.name ?? task.status;
    case 'assignee':
      return task.assigneeId
        ? (s.team!.members[task.assigneeId]?.name ?? task.assigneeId)
        : t('task.unassigned');
    case 'priority':
      return `P${task.priority} — ${t(`priority.${task.priority}`)}`;
    case 'project':
      return s.projects[task.projectId]?.name ?? '';
    default:
      return '';
  }
}

type Row = { kind: 'group'; label: string; count: number } | { kind: 'task'; task: Task };

export function ListView({ projectId, route }: { projectId: string | null; route: Route }) {
  const store = useStore();
  const data = useApp((s) => s.data);
  const me = useApp((s) => s.me)!;
  const lead = isLead(data, me);
  const sort = (route.query.get('sort') as SortKey | null) ?? 'status';
  const dir = route.query.get('dir') === 'desc' ? -1 : 1;
  const group = (route.query.get('group') as GroupKey | null) ?? 'none';
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const query = useMemo(() => queryFromParams(route.query), [route.query.toString()]);
  const now = Date.now();

  const rows = useMemo<Row[]>(() => {
    const tasks = filterTasks(data, projectId ? { ...query, projectId } : query);
    const sorted = [...tasks].sort((a, b) => {
      const va = sortValue(data, a, sort);
      const vb = sortValue(data, b, sort);
      return (va < vb ? -1 : va > vb ? 1 : a.order < b.order ? -1 : 1) * dir;
    });
    if (group === 'none') return sorted.map((task) => ({ kind: 'task', task }));
    const groups = new Map<string, Task[]>();
    for (const task of sorted) {
      const g = groupLabel(data, task, group);
      groups.set(g, [...(groups.get(g) ?? []), task]);
    }
    const out: Row[] = [];
    for (const [label, list] of groups) {
      out.push({ kind: 'group', label, count: list.length });
      for (const task of list) out.push({ kind: 'task', task });
    }
    return out;
  }, [data, query, projectId, sort, dir, group]);

  const taskRows = rows.filter((r): r is { kind: 'task'; task: Task } => r.kind === 'task');
  const setSort = (key: SortKey) =>
    setQuery({ sort: key, dir: sort === key && dir === 1 ? 'desc' : null }, true);
  const toggle = (id: string) => {
    const n = new Set(selected);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    setSelected(n);
  };
  const allSelected = taskRows.length > 0 && taskRows.every((r) => selected.has(r.task.id));

  const bulk = (fn: (task: Task) => AnyDraft | null) => {
    const drafts = [...selected]
      .map((id) => data.tasks[id])
      .filter((x): x is Task => !!x)
      .map(fn)
      .filter((d): d is AnyDraft => !!d);
    if (drafts.length) {
      store.dispatch(drafts);
      store.toast(t('bulk.done', { n: drafts.length }));
    }
  };

  const Th = ({ k, label }: { k: SortKey; label: string }) => (
    <span role="columnheader" aria-sort={sort === k ? (dir === 1 ? 'ascending' : 'descending') : 'none'}>
      <button class="th" onClick={() => setSort(k)}>
        {label} {sort === k ? (dir === 1 ? '▲' : '▼') : ''}
      </button>
    </span>
  );

  return (
    <div class="listview">
      <div class="listview__toolbar">
        <label class="row small">
          {t('list.groupBy')}
          <select
            value={group}
            onChange={(e) =>
              setQuery(
                {
                  group:
                    (e.target as HTMLSelectElement).value === 'none'
                      ? null
                      : (e.target as HTMLSelectElement).value,
                },
                true,
              )
            }
          >
            <option value="none">{t('list.noGroup')}</option>
            <option value="status">{t('task.status')}</option>
            <option value="assignee">{t('task.assignee')}</option>
            <option value="priority">{t('task.priority')}</option>
            {!projectId && hasManyProjects(data) && <option value="project">{t('task.project')}</option>}
          </select>
        </label>
        <span class="muted small">{t('list.count', { n: taskRows.length })}</span>
        {lead && selected.size > 0 && (
          <BulkBar count={selected.size} bulk={bulk} data={data} onClear={() => setSelected(new Set())} />
        )}
      </div>
      <div class="table" role="table" aria-label={t('view.list')} aria-rowcount={taskRows.length}>
        <div class="tr tr--head" role="row">
          {lead && (
            <span class="td td--check">
              <input
                type="checkbox"
                aria-label={t('bulk.selectAll')}
                checked={allSelected}
                onChange={() =>
                  setSelected(allSelected ? new Set() : new Set(taskRows.map((r) => r.task.id)))
                }
              />
            </span>
          )}
          <Th k="priority" label="P" />
          <Th k="title" label={t('task.title')} />
          <Th k="status" label={t('task.status')} />
          <Th k="assignee" label={t('task.assignee')} />
          <Th k="due" label={t('task.due')} />
          <Th k="estimate" label={t('task.estimate')} />
        </div>
        <VirtualList
          items={rows}
          rowHeight={ROW}
          class="table__body"
          render={(r) =>
            r.kind === 'group' ? (
              <div class="tr tr--group" role="row" key={'g' + r.label}>
                <strong>{r.label}</strong> <span class="muted">{r.count}</span>
              </div>
            ) : (
              <div class={`tr ${selected.has(r.task.id) ? 'is-selected' : ''}`} role="row" key={r.task.id}>
                {lead && (
                  <span class="td td--check">
                    <input
                      type="checkbox"
                      aria-label={t('bulk.select')}
                      checked={selected.has(r.task.id)}
                      onChange={() => toggle(r.task.id)}
                    />
                  </span>
                )}
                <span class="td td--prio" role="cell">
                  <span class="prio" style={{ background: PRIORITY_COLORS[r.task.priority] }} />P
                  {r.task.priority}
                </span>
                <span class="td td--title" role="cell">
                  <a
                    href={`#${route.path}?${new URLSearchParams({ ...Object.fromEntries(route.query), task: r.task.id })}`}
                    data-task={r.task.id}
                  >
                    {r.task.title}
                  </a>
                  {r.task.labels.map((l) => (
                    <span key={l} class="label">
                      {l}
                    </span>
                  ))}
                </span>
                <span class="td" role="cell">
                  {data.team!.settings.workflow.find((w) => w.id === r.task.status)?.name}
                </span>
                <span class="td" role="cell">
                  {r.task.assigneeId && (
                    <Avatar
                      member={data.team!.members[r.task.assigneeId]}
                      userId={r.task.assigneeId}
                      size={20}
                    />
                  )}{' '}
                  {r.task.assigneeId ? (
                    data.team!.members[r.task.assigneeId]?.name
                  ) : (
                    <span class="muted">—</span>
                  )}
                </span>
                <span class={`td ${isOverdue(data, r.task, now) ? 'text-danger' : ''}`} role="cell">
                  {fmtDate(r.task.dueAt)}
                </span>
                <span class="td" role="cell">
                  {r.task.estimate
                    ? `${r.task.estimate.value}${r.task.estimate.unit === 'h' ? t('unit.h') : t('unit.pt')}`
                    : ''}
                </span>
              </div>
            )
          }
        />
        {taskRows.length === 0 && <div class="empty">{t('list.empty')}</div>}
      </div>
    </div>
  );
}

function BulkBar({
  count,
  bulk,
  data,
  onClear,
}: {
  count: number;
  bulk: (fn: (t: Task) => AnyDraft | null) => void;
  data: State;
  onClear: () => void;
}) {
  return (
    <div class="bulkbar" role="toolbar" aria-label={t('bulk.title')}>
      <strong>{t('bulk.selected', { n: count })}</strong>
      <select
        aria-label={t('bulk.assign')}
        value=""
        onChange={(e) => {
          const v = (e.target as HTMLSelectElement).value;
          bulk((task) => assignDraft(task.id, v === '__none' ? null : v));
        }}
      >
        <option value="">{t('bulk.assign')}…</option>
        <option value="__none">{t('task.unassigned')}</option>
        {assignableMembers(data).map((m) => (
          <option key={m.userId} value={m.userId}>
            {m.name}
          </option>
        ))}
      </select>
      <select
        aria-label={t('bulk.status')}
        value=""
        onChange={(e) => {
          const v = (e.target as HTMLSelectElement).value;
          bulk((task) => (task.status === v ? null : moveDraft(data, task, v, Number.MAX_SAFE_INTEGER)));
        }}
      >
        <option value="">{t('bulk.status')}…</option>
        {data.team!.settings.workflow.map((w) => (
          <option key={w.id} value={w.id}>
            {w.name}
          </option>
        ))}
      </select>
      <label class="row small">
        {t('bulk.due')}
        <input
          type="date"
          onChange={(e) =>
            bulk((task) =>
              updateDraft(task.id, { dueAt: fromDateInput((e.target as HTMLInputElement).value) }),
            )
          }
        />
      </label>
      <button class="btn btn--sm btn--ghost" onClick={onClear}>
        {t('bulk.clear')}
      </button>
    </div>
  );
}
