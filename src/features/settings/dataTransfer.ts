// Експорт/імпорт журналу (JSON) та експорт задач у CSV.
import type { AppStore } from '../../app/store';
import type { State } from '../../domain/types';
import { estimateHours, statusCategory } from '../../domain/defaults';
import { t } from '../../i18n';

export function download(name: string, content: string | Blob, type = 'application/json'): void {
  const blob = content instanceof Blob ? content : new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportJson(store: AppStore): void {
  const payload = {
    format: 'taskboard-events',
    version: 1,
    exportedAt: new Date().toISOString(),
    events: store.allEvents(),
  };
  download(`taskboard-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(payload));
}

export function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? '' : String(v);
  // Захист від CSV-інʼєкцій формул у Excel/Sheets
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n;]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** Таблиця задач (заголовок + рядки): для CSV і аркуша «Задачі» в Google Таблиці. */
export function taskRows(s: State): (string | number)[][] {
  const head = [
    'id',
    'title',
    'project',
    'status',
    'category',
    'assignee',
    'priority',
    'labels',
    'due',
    'estimate_h',
    'time_spent_h',
    'created',
    'done',
  ];
  const rows: (string | number)[][] = Object.values(s.tasks)
    .filter((x) => !x.deleted)
    .map((x) => [
      x.id,
      x.title,
      s.projects[x.projectId]?.name ?? x.projectId,
      s.team?.settings.workflow.find((w) => w.id === x.status)?.name ?? x.status,
      statusCategory(s, x.status) ?? '',
      x.assigneeId ? (s.team?.members[x.assigneeId]?.name ?? x.assigneeId) : '',
      `P${x.priority}`,
      x.labels.join(' '),
      x.dueAt ? new Date(x.dueAt).toISOString().slice(0, 10) : '',
      estimateHours(s, x),
      Math.round((x.timeSpentMs / 3600_000) * 100) / 100,
      new Date(x.createdAt).toISOString(),
      x.doneAt ? new Date(x.doneAt).toISOString() : '',
    ]);
  return [head, ...rows];
}

export function exportCsv(store: AppStore): void {
  const [head, ...rows] = taskRows(store.state.data);
  const csv = '﻿' + [head!, ...rows].map((r) => r.map(csvCell).join(',')).join('\n');
  download(`taskboard-tasks-${new Date().toISOString().slice(0, 10)}.csv`, csv, 'text/csv;charset=utf-8');
}

const MAX_IMPORT_BYTES = 50 * 1024 * 1024;

/** Імпорт JSON-журналу. replace=true — замінити локальні дані, інакше злити. */
export async function importFile(store: AppStore, file: File, replace: boolean): Promise<void> {
  if (file.size > MAX_IMPORT_BYTES) {
    store.toast(t('data.tooLarge'), 'error');
    return;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(await file.text());
  } catch {
    store.toast(t('data.badJson'), 'error');
    return;
  }
  const events = Array.isArray(parsed) ? parsed : (parsed as { events?: unknown })?.events;
  if (!Array.isArray(events)) {
    store.toast(t('data.badJson'), 'error');
    return;
  }
  const res = replace ? await store.resetWith(events) : await store.receive(events, true);
  await store.flush();
  store.toast(t('data.imported', { n: res.added, bad: res.errors.length }));
  if (replace) {
    // Після заміни — обрати себе серед учасників
    store.setOnboarding(null);
  }
}
