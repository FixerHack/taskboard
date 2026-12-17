// Правила автоматизації: «коли → якщо → то». Виконуються детерміновано під час replay.
import { useState } from 'preact/hooks';
import { useApp, useStore } from '../../app/context';
import { assignableMembers } from '../../app/selectors';
import { isLead } from '../../domain/permissions';
import { ulid } from '../../domain/ulid';
import type { Priority, Rule, RuleAction, RuleCondition, RuleTrigger } from '../../domain/types';
import { t } from '../../i18n';

const PRESETS: Omit<Rule, 'id'>[] = [
  {
    name: 'Done → зняти виконавця',
    enabled: true,
    trigger: { type: 'task.moved', toStatus: 'done' },
    conditions: [],
    actions: [
      { type: 'setAssignee', userId: null },
      { type: 'notify', target: 'lead' },
    ],
  },
  {
    name: 'P0 → мітка urgent',
    enabled: true,
    trigger: { type: 'task.created' },
    conditions: [{ field: 'priority', op: 'eq', value: 0 }],
    actions: [
      { type: 'addLabel', label: 'urgent' },
      { type: 'notify', target: 'lead' },
    ],
  },
  {
    name: 'Review → сповістити автора',
    enabled: true,
    trigger: { type: 'task.moved', toStatus: 'review' },
    conditions: [],
    actions: [{ type: 'notify', target: 'author' }],
  },
];

export default function Rules() {
  const store = useStore();
  const data = useApp((s) => s.data);
  const me = useApp((s) => s.me)!;
  const lead = isLead(data, me);
  const rules = Object.values(data.rules);
  const [edit, setEdit] = useState<(Omit<Rule, 'id'> & { id: string }) | null>(null);
  const wf = data.team!.settings.workflow;
  const statusName = (id: string | null) =>
    id ? (wf.find((w) => w.id === id)?.name ?? id) : t('rules.anyStatus');
  const describeTrigger = (tr: RuleTrigger) =>
    tr.type === 'task.moved'
      ? t('rules.trigger.moved', { status: statusName(tr.toStatus) })
      : t(`rules.trigger.${tr.type === 'task.created' ? 'created' : 'assigned'}`);
  const describeAction = (a: RuleAction) => {
    switch (a.type) {
      case 'setAssignee':
        return a.userId
          ? t('rules.action.assignTo', { name: data.team!.members[a.userId]?.name ?? a.userId })
          : t('rules.action.unassign');
      case 'addLabel':
        return t('rules.action.addLabel', { label: a.label });
      case 'removeLabel':
        return t('rules.action.removeLabel', { label: a.label });
      case 'setPriority':
        return t('rules.action.setPriority', { p: a.priority });
      case 'moveTo':
        return t('rules.action.moveTo', { status: statusName(a.status) });
      case 'notify':
        return t('rules.action.notify', { who: t(`rules.target.${a.target}`) });
    }
  };
  const save = (r: Omit<Rule, 'id'> & { id: string }) => {
    const { id, ...payload } = r;
    store.dispatch({ type: 'rule.upsert', entity: id, payload });
  };

  return (
    <div class="page">
      <h1>{t('nav.rules')}</h1>
      <p class="muted">{t('rules.intro')}</p>
      {rules.length === 0 && <div class="empty">{t('rules.empty')}</div>}
      <ul class="plain rules">
        {rules.map((r) => (
          <li key={r.id} class="panel rule">
            <label class="check">
              <input
                type="checkbox"
                checked={r.enabled}
                disabled={!lead}
                onChange={() => save({ ...r, enabled: !r.enabled })}
                aria-label={t('rules.enabled')}
              />
              <strong>{r.name}</strong>
            </label>
            <p class="small">
              <span class="muted">{t('rules.when')}</span> {describeTrigger(r.trigger)}
              {r.conditions.length > 0 && (
                <>
                  {' '}
                  <span class="muted">{t('rules.if')}</span>{' '}
                  {r.conditions
                    .map(
                      (c) => `${t(`rules.field.${c.field}`)} ${c.op === 'neq' ? '≠' : '='} ${c.value ?? '—'}`,
                    )
                    .join(', ')}
                </>
              )}{' '}
              <span class="muted">{t('rules.then')}</span> {r.actions.map(describeAction).join('; ')}
            </p>
            {lead && (
              <div class="row">
                <button class="btn btn--sm" onClick={() => setEdit({ ...r })}>
                  {t('action.edit')}
                </button>
                <button
                  class="btn btn--sm btn--ghost"
                  onClick={() => store.dispatch({ type: 'rule.delete', entity: r.id, payload: {} })}
                >
                  {t('action.remove')}
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {lead &&
        (edit ? (
          <RuleEditor rule={edit} onSave={(r) => (save(r), setEdit(null))} onCancel={() => setEdit(null)} />
        ) : (
          <div class="row wrap">
            <button
              class="btn btn--primary"
              onClick={() =>
                setEdit({
                  id: ulid(),
                  name: '',
                  enabled: true,
                  trigger: { type: 'task.moved', toStatus: null },
                  conditions: [],
                  actions: [],
                })
              }
            >
              {t('rules.new')}
            </button>
            {PRESETS.map((p) => (
              <button key={p.name} class="btn btn--ghost" onClick={() => setEdit({ ...p, id: ulid() })}>
                + {p.name}
              </button>
            ))}
          </div>
        ))}
      <p class="muted small">{t('rules.dueNote')}</p>
    </div>
  );
}

function RuleEditor({
  rule,
  onSave,
  onCancel,
}: {
  rule: Omit<Rule, 'id'> & { id: string };
  onSave: (r: Omit<Rule, 'id'> & { id: string }) => void;
  onCancel: () => void;
}) {
  const data = useApp((s) => s.data);
  const [r, setR] = useState(rule);
  const wf = data.team!.settings.workflow;
  const members = assignableMembers(data);
  const setAction = (i: number, a: RuleAction) =>
    setR({ ...r, actions: r.actions.map((x, j) => (j === i ? a : x)) });
  const setCond = (i: number, c: RuleCondition) =>
    setR({ ...r, conditions: r.conditions.map((x, j) => (j === i ? c : x)) });
  return (
    <form
      class="panel form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!r.name.trim() || !r.actions.length) return;
        // Мітки нормалізуємо при збереженні, щоб під час набору можна було ставити пробіли.
        const actions = r.actions
          .map((a) =>
            a.type === 'addLabel' || a.type === 'removeLabel' ? { ...a, label: a.label.trim() } : a,
          )
          .filter((a) => !((a.type === 'addLabel' || a.type === 'removeLabel') && !a.label));
        if (actions.length) onSave({ ...r, name: r.name.trim().slice(0, 100), actions });
      }}
    >
      <label class="field">
        <span class="field__label">{t('rules.name')}</span>
        <input
          required
          value={r.name}
          onInput={(e) => setR({ ...r, name: (e.target as HTMLInputElement).value })}
        />
      </label>
      <div class="field">
        <span class="field__label">{t('rules.when')}</span>
        <div class="row">
          <select
            value={r.trigger.type}
            aria-label={t('rules.when')}
            onChange={(e) => {
              const type = (e.target as HTMLSelectElement).value as RuleTrigger['type'];
              setR({ ...r, trigger: type === 'task.moved' ? { type, toStatus: null } : { type } });
            }}
          >
            <option value="task.moved">{t('rules.trigger.movedShort')}</option>
            <option value="task.created">{t('rules.trigger.created')}</option>
            <option value="task.assigned">{t('rules.trigger.assigned')}</option>
          </select>
          {r.trigger.type === 'task.moved' && (
            <select
              value={r.trigger.toStatus ?? ''}
              aria-label={t('task.status')}
              onChange={(e) =>
                setR({
                  ...r,
                  trigger: { type: 'task.moved', toStatus: (e.target as HTMLSelectElement).value || null },
                })
              }
            >
              <option value="">{t('rules.anyStatus')}</option>
              {wf.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>
      <div class="field">
        <span class="field__label">{t('rules.if')}</span>
        {r.conditions.map((c, i) => (
          <div class="row" key={i}>
            <select
              value={c.field}
              aria-label={t('rules.field')}
              onChange={(e) =>
                setCond(i, { ...c, field: (e.target as HTMLSelectElement).value as RuleCondition['field'] })
              }
            >
              <option value="priority">{t('rules.field.priority')}</option>
              <option value="label">{t('rules.field.label')}</option>
              <option value="projectId">{t('rules.field.projectId')}</option>
              <option value="assigneeId">{t('rules.field.assigneeId')}</option>
            </select>
            <select
              value={c.op}
              aria-label={t('rules.op')}
              onChange={(e) =>
                setCond(i, { ...c, op: (e.target as HTMLSelectElement).value as RuleCondition['op'] })
              }
            >
              <option value="eq">=</option>
              <option value="neq">≠</option>
            </select>
            <input
              value={c.value ?? ''}
              aria-label={t('rules.value')}
              onInput={(e) => {
                const v = (e.target as HTMLInputElement).value;
                setCond(i, { ...c, value: c.field === 'priority' ? Number(v) : v });
              }}
            />
            <button
              type="button"
              class="icon-btn icon-btn--sm"
              aria-label={t('action.remove')}
              onClick={() => setR({ ...r, conditions: r.conditions.filter((_, j) => j !== i) })}
            >
              ✕
            </button>
          </div>
        ))}
        <button
          type="button"
          class="btn btn--sm btn--ghost"
          onClick={() =>
            setR({ ...r, conditions: [...r.conditions, { field: 'priority', op: 'eq', value: 0 }] })
          }
        >
          + {t('rules.addCondition')}
        </button>
      </div>
      <div class="field">
        <span class="field__label">{t('rules.then')}</span>
        {r.actions.map((a, i) => (
          <div class="row" key={i}>
            <select
              value={a.type}
              aria-label={t('rules.action')}
              onChange={(e) => {
                const type = (e.target as HTMLSelectElement).value;
                const defaults: Record<string, RuleAction> = {
                  setAssignee: { type: 'setAssignee', userId: null },
                  addLabel: { type: 'addLabel', label: 'urgent' },
                  removeLabel: { type: 'removeLabel', label: '' },
                  setPriority: { type: 'setPriority', priority: 0 },
                  moveTo: { type: 'moveTo', status: wf[0]!.id },
                  notify: { type: 'notify', target: 'lead' },
                };
                setAction(i, defaults[type]!);
              }}
            >
              <option value="setAssignee">{t('rules.a.setAssignee')}</option>
              <option value="addLabel">{t('rules.a.addLabel')}</option>
              <option value="removeLabel">{t('rules.a.removeLabel')}</option>
              <option value="setPriority">{t('rules.a.setPriority')}</option>
              <option value="moveTo">{t('rules.a.moveTo')}</option>
              <option value="notify">{t('rules.a.notify')}</option>
            </select>
            {a.type === 'setAssignee' && (
              <select
                value={a.userId ?? ''}
                aria-label={t('task.assignee')}
                onChange={(e) =>
                  setAction(i, { type: 'setAssignee', userId: (e.target as HTMLSelectElement).value || null })
                }
              >
                <option value="">{t('task.unassigned')}</option>
                {members.map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.name}
                  </option>
                ))}
              </select>
            )}
            {(a.type === 'addLabel' || a.type === 'removeLabel') && (
              <input
                value={a.label}
                aria-label={t('task.labels')}
                onInput={(e) =>
                  setAction(i, {
                    type: a.type,
                    label: (e.target as HTMLInputElement).value.toLowerCase().slice(0, 40),
                  })
                }
              />
            )}
            {a.type === 'setPriority' && (
              <select
                value={a.priority}
                aria-label={t('task.priority')}
                onChange={(e) =>
                  setAction(i, {
                    type: 'setPriority',
                    priority: Number((e.target as HTMLSelectElement).value) as Priority,
                  })
                }
              >
                {[0, 1, 2, 3].map((p) => (
                  <option key={p} value={p}>
                    P{p}
                  </option>
                ))}
              </select>
            )}
            {a.type === 'moveTo' && (
              <select
                value={a.status}
                aria-label={t('task.status')}
                onChange={(e) =>
                  setAction(i, { type: 'moveTo', status: (e.target as HTMLSelectElement).value })
                }
              >
                {wf.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            )}
            {a.type === 'notify' && (
              <select
                value={a.target}
                aria-label={t('rules.a.notify')}
                onChange={(e) =>
                  setAction(i, { type: 'notify', target: (e.target as HTMLSelectElement).value as 'lead' })
                }
              >
                <option value="lead">{t('rules.target.lead')}</option>
                <option value="assignee">{t('rules.target.assignee')}</option>
                <option value="author">{t('rules.target.author')}</option>
              </select>
            )}
            <button
              type="button"
              class="icon-btn icon-btn--sm"
              aria-label={t('action.remove')}
              onClick={() => setR({ ...r, actions: r.actions.filter((_, j) => j !== i) })}
            >
              ✕
            </button>
          </div>
        ))}
        <button
          type="button"
          class="btn btn--sm btn--ghost"
          onClick={() => setR({ ...r, actions: [...r.actions, { type: 'notify', target: 'lead' }] })}
        >
          + {t('rules.addAction')}
        </button>
      </div>
      <div class="row">
        <button class="btn btn--primary" disabled={!r.name.trim() || r.actions.length === 0}>
          {t('action.save')}
        </button>
        <button type="button" class="btn btn--ghost" onClick={onCancel}>
          {t('action.cancel')}
        </button>
      </div>
    </form>
  );
}
