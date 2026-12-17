import { useState } from 'preact/hooks';
import { useApp, useStore } from '../../app/context';
import { setQuery, type Route } from '../../app/router';
import { createTaskDraft, createTaskForEachDrafts } from '../../app/actions';
import { assignableMembers, projectList } from '../../app/selectors';
import { fromDateInput } from '../../app/format';
import { firstStatusOf } from '../../domain/defaults';
import { isLead } from '../../domain/permissions';
import type { Estimate, Priority } from '../../domain/types';
import { t } from '../../i18n';
import { Modal } from '../../ui/Modal';
import { Icon } from '../../ui/Icon';

/** Значення опції «Всім» у виборі виконавця. */
const EVERYONE = '*';

export function NewTaskModal({ route }: { route: Route }) {
  const store = useStore();
  const data = useApp((s) => s.data);
  const me = useApp((s) => s.me)!;
  const lead = isLead(data, me);
  const projects = projectList(data).filter((p) => !p.archived);
  const routeProject = route.parts[0] === 'p' ? route.parts[1] : undefined;
  const templates = Object.values(data.templates);
  const [f, setF] = useState({
    title: '',
    descriptionMd: '',
    projectId: routeProject ?? projects[0]?.id ?? '',
    status: firstStatusOf(data, 'todo') ?? data.team!.settings.workflow[0]!.id,
    assigneeId: '',
    priority: 2 as Priority,
    due: '',
    estimate: '',
    unit: 'h' as Estimate['unit'],
    labels: '',
    checklist: [] as string[],
  });
  const close = () => setQuery({ new: null });
  const upd = (patch: Partial<typeof f>) => setF({ ...f, ...patch });

  const applyTemplate = (id: string) => {
    const tpl = data.templates[id];
    if (!tpl) return;
    upd({
      title: tpl.task.title ?? f.title,
      descriptionMd: tpl.task.descriptionMd ?? f.descriptionMd,
      priority: tpl.task.priority ?? f.priority,
      labels: tpl.task.labels?.join(', ') ?? f.labels,
      estimate: tpl.task.estimate ? String(tpl.task.estimate.value) : f.estimate,
      unit: tpl.task.estimate?.unit ?? f.unit,
      checklist: tpl.task.checklist ?? [],
    });
  };

  const submit = (e: Event) => {
    e.preventDefault();
    if (!f.title.trim() || !f.projectId) return;
    const est = Number(f.estimate);
    const input = {
      projectId: f.projectId,
      title: f.title.trim(),
      descriptionMd: f.descriptionMd,
      status: f.status,
      assigneeId: f.assigneeId && f.assigneeId !== EVERYONE ? f.assigneeId : null,
      priority: f.priority,
      dueAt: fromDateInput(f.due),
      estimate: f.estimate && est > 0 ? { unit: f.unit, value: est } : null,
      labels: f.labels
        .split(',')
        .map((x) => x.trim().toLowerCase())
        .filter(Boolean),
      checklist: f.checklist,
    };
    // «Всім»: окрема задача кожному, одна дія для скасування
    const applied = store.dispatch(
      f.assigneeId === EVERYONE
        ? createTaskForEachDrafts(
            data,
            input,
            assignableMembers(data).map((m) => m.userId),
          )
        : createTaskDraft(data, input),
    );
    if (applied.length) {
      if (f.assigneeId === EVERYONE) store.toast(t('task.forEveryoneDone', { n: applied.length }));
      if (!lead) store.toast(t('task.proposedHint'));
      close();
    }
  };

  if (projects.length === 0) {
    return (
      <Modal onClose={close} label={t('task.new')}>
        <div class="modal__head">
          <h2>{t('task.new')}</h2>
        </div>
        <p>{t('project.noneYet')}</p>
        {lead && (
          <a class="btn btn--primary" href="#/settings/projects">
            {t('project.new')}
          </a>
        )}
      </Modal>
    );
  }

  return (
    <Modal onClose={close} label={t('task.new')}>
      <form onSubmit={submit} class="form">
        <div class="modal__head">
          <h2>{lead ? t('task.new') : t('task.propose')}</h2>
          <button type="button" class="icon-btn" onClick={close} aria-label={t('common.close')}>
            <Icon name="x" />
          </button>
        </div>
        {!lead && <p class="muted small">{t('task.proposedHint')}</p>}
        {templates.length > 0 && (
          <label class="field">
            <span class="field__label">{t('template.use')}</span>
            <select onChange={(e) => applyTemplate((e.target as HTMLSelectElement).value)}>
              <option value="">—</option>
              {templates.map((tp) => (
                <option key={tp.id} value={tp.id}>
                  {tp.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label class="field">
          <span class="field__label">{t('task.title')}</span>
          <input
            autofocus
            required
            maxLength={300}
            value={f.title}
            onInput={(e) => upd({ title: (e.target as HTMLInputElement).value })}
          />
        </label>
        <label class="field">
          <span class="field__label">{t('task.description')}</span>
          <textarea
            class="textarea"
            rows={3}
            value={f.descriptionMd}
            onInput={(e) => upd({ descriptionMd: (e.target as HTMLTextAreaElement).value })}
          />
        </label>
        <div class="grid2">
          {projects.length > 1 && (
            <label class="field">
              <span class="field__label">{t('task.project')}</span>
              <select
                value={f.projectId}
                onChange={(e) => upd({ projectId: (e.target as HTMLSelectElement).value })}
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {lead && (
            <label class="field">
              <span class="field__label">{t('task.status')}</span>
              <select
                value={f.status}
                onChange={(e) => upd({ status: (e.target as HTMLSelectElement).value })}
              >
                {data
                  .team!.settings.workflow.filter((w) => w.category !== 'proposed')
                  .map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
              </select>
            </label>
          )}
          {lead && (
            <label class="field">
              <span class="field__label">{t('task.assignee')}</span>
              <select
                value={f.assigneeId}
                onChange={(e) => upd({ assigneeId: (e.target as HTMLSelectElement).value })}
              >
                <option value="">{t('task.unassigned')}</option>
                <option value={EVERYONE}>{t('task.forEveryone')}</option>
                {assignableMembers(data).map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label class="field">
            <span class="field__label">{t('task.priority')}</span>
            <select
              value={f.priority}
              onChange={(e) => upd({ priority: Number((e.target as HTMLSelectElement).value) as Priority })}
            >
              {[0, 1, 2, 3].map((p) => (
                <option key={p} value={p}>
                  P{p} — {t(`priority.${p}`)}
                </option>
              ))}
            </select>
          </label>
          <label class="field">
            <span class="field__label">{t('task.due')}</span>
            <input
              type="date"
              value={f.due}
              onInput={(e) => upd({ due: (e.target as HTMLInputElement).value })}
            />
          </label>
          <label class="field">
            <span class="field__label">{t('task.estimate')}</span>
            <span class="row">
              <input
                type="number"
                min="0"
                step="0.5"
                value={f.estimate}
                style={{ width: '5rem' }}
                onInput={(e) => upd({ estimate: (e.target as HTMLInputElement).value })}
              />
              <select
                value={f.unit}
                aria-label={t('task.estimateUnit')}
                onChange={(e) => upd({ unit: (e.target as HTMLSelectElement).value as Estimate['unit'] })}
              >
                <option value="h">{t('unit.hours')}</option>
                <option value="pt">{t('unit.points')}</option>
              </select>
            </span>
          </label>
        </div>
        <label class="field">
          <span class="field__label">{t('task.labels')}</span>
          <input
            value={f.labels}
            placeholder="bug, frontend"
            onInput={(e) => upd({ labels: (e.target as HTMLInputElement).value })}
          />
        </label>
        {f.checklist.length > 0 && (
          <p class="muted small">{t('template.checklistItems', { n: f.checklist.length })}</p>
        )}
        <div class="row row--end">
          <button type="button" class="btn btn--ghost" onClick={close}>
            {t('action.cancel')}
          </button>
          <button class="btn btn--primary" disabled={!f.title.trim()}>
            {lead ? t('action.create') : t('task.propose')}
          </button>
        </div>
      </form>
    </Modal>
  );
}
