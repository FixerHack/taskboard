// Налаштування: профіль, команда, учасники, workflow, проєкти, шаблони, синхронізація, дані.
import { useState } from 'preact/hooks';
import { useApp, useStore } from '../../app/context';
import { activeMembers, projectList } from '../../app/selectors';
import { slugify } from '../../app/format';
import { addMember, freeUserId } from '../../app/members';
import { isLead, isManagerRole } from '../../domain/permissions';
import { MAX_LEADS, type Member, type Role } from '../../domain/types';
import { ulid } from '../../domain/ulid';
import type { StatusCategory, WorkflowStatus } from '../../domain/types';
import { getLang, setLang, t, type Lang } from '../../i18n';
import { Avatar } from '../../ui/Avatar';
import { SyncSetup, syncErrorText } from './SyncSetup';
import { PasswordCell, issueAccess, useAccounts, useServerAdmin } from './AccessPanel';
import { services } from '../../app/services';
import { exportCsv, exportJson, importFile } from './dataTransfer';
import { EstimateInput, LabelsInput } from '../task-card/TaskModal';

const TABS = ['profile', 'team', 'members', 'workflow', 'projects', 'templates', 'sync', 'data'] as const;

export default function Settings({ tab }: { tab: string }) {
  const current = (TABS as readonly string[]).includes(tab) ? tab : 'team';
  return (
    <div class="page settings">
      <h1>{t('nav.settings')}</h1>
      <nav class="tabs" aria-label={t('nav.settings')}>
        {TABS.map((x) => (
          <a
            key={x}
            href={`#/settings/${x}`}
            class={x === current ? 'is-active' : ''}
            aria-current={x === current ? 'page' : undefined}
          >
            {t(`settings.${x}`)}
          </a>
        ))}
      </nav>
      <div class="settings__body">
        {current === 'profile' && <Profile />}
        {current === 'team' && <TeamTab />}
        {current === 'members' && <Members />}
        {current === 'workflow' && <Workflow />}
        {current === 'projects' && <Projects />}
        {current === 'templates' && <Templates />}
        {current === 'sync' && <SyncTab />}
        {current === 'data' && <DataTab />}
      </div>
    </div>
  );
}

function useLead() {
  const data = useApp((s) => s.data);
  const me = useApp((s) => s.me)!;
  const role = data.team?.members[me]?.role;
  return { data, me, lead: isLead(data, me), admin: role === 'admin', role };
}

function Profile() {
  const store = useStore();
  const { data, me } = useLead();
  const sync = useApp((s) => s.sync);
  const m = data.team!.members[me]!;
  return (
    <section class="panel">
      <div class="row">
        <Avatar member={m} size={48} />
        <div>
          <strong>{m.name}</strong>
          <div class="muted">
            @{m.userId} · {t(`role.${m.role}`)}
          </div>
        </div>
      </div>
      <label class="field">
        <span class="field__label">{t('settings.language')}</span>
        <select value={getLang()} onChange={(e) => setLang((e.target as HTMLSelectElement).value as Lang)}>
          <option value="uk">Українська</option>
          <option value="en">English</option>
        </select>
      </label>
      {m.role !== 'viewer' && (
        <label class="field">
          <span class="field__label">{t('member.capacity')}</span>
          <input
            type="number"
            min="0"
            max="168"
            style={{ width: '8rem' }}
            placeholder="—"
            value={m.capacityHoursPerWeek || ''}
            onChange={(e) =>
              store.dispatch({
                type: 'team.member.update',
                entity: data.team!.id,
                payload: {
                  userId: me,
                  capacityHoursPerWeek: Math.min(
                    168,
                    Math.max(0, Number((e.target as HTMLInputElement).value) || 0),
                  ),
                },
              })
            }
          />
          <span class="muted small">{t('settings.capacityHint')}</span>
        </label>
      )}
      {sync.status === 'local' && (
        <div class="field">
          <span class="field__label">{t('settings.switchUser')}</span>
          <p class="muted small">{t('settings.switchUserHint')}</p>
          <div class="row wrap">
            {activeMembers(data)
              .filter((x) => x.userId !== me)
              .map((x) => (
                <button key={x.userId} class="btn btn--sm" onClick={() => void store.setMe(x.userId)}>
                  <Avatar member={x} size={18} /> {x.name}
                </button>
              ))}
          </div>
        </div>
      )}
    </section>
  );
}

function TeamTab() {
  const store = useStore();
  const { data, me, lead, role } = useLead();
  const team = data.team!;
  const [name, setName] = useState(team.name);
  const others = activeMembers(data).filter((m) => m.userId !== me && !isManagerRole(m.role));
  const [to, setTo] = useState('');
  return (
    <section class="panel form">
      <label class="field">
        <span class="field__label">{t('onb.teamName')}</span>
        <input
          value={name}
          disabled={!lead}
          onInput={(e) => setName((e.target as HTMLInputElement).value)}
          onBlur={() =>
            name.trim() &&
            name !== team.name &&
            store.dispatch({ type: 'team.update', entity: team.id, payload: { name: name.trim() } })
          }
        />
      </label>
      <label class="check">
        <input
          type="checkbox"
          disabled={!lead}
          checked={team.settings.allowSelfAssign}
          onChange={(e) =>
            store.dispatch({
              type: 'team.update',
              entity: team.id,
              payload: { settings: { allowSelfAssign: (e.target as HTMLInputElement).checked } },
            })
          }
        />
        {t('settings.allowSelfAssign')}
      </label>
      <label class="field">
        <span class="field__label">{t('settings.hoursPerPoint')}</span>
        <input
          type="number"
          min="0.5"
          step="0.5"
          disabled={!lead}
          value={team.settings.hoursPerPoint}
          onChange={(e) => {
            const v = Number((e.target as HTMLInputElement).value);
            if (v > 0)
              store.dispatch({
                type: 'team.update',
                entity: team.id,
                payload: { settings: { hoursPerPoint: v } },
              });
          }}
        />
      </label>
      {lead && (
        <div class="field">
          <span class="field__label">{t('settings.transferLead')}</span>
          <p class="muted small">{t('settings.transferLeadHint', { role: t(`role.${role}`) })}</p>
          <div class="row">
            <select value={to} onChange={(e) => setTo((e.target as HTMLSelectElement).value)}>
              <option value="">—</option>
              {others.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.name} · {t(`role.${m.role}`)}
                </option>
              ))}
            </select>
            <button
              class="btn btn--danger"
              disabled={!to}
              onClick={() =>
                confirm(
                  t('settings.confirmTransfer', {
                    role: t(`role.${role}`),
                    name: team.members[to]?.name ?? to,
                  }),
                ) && store.dispatch({ type: 'team.transferLead', entity: team.id, payload: { userId: to } })
              }
            >
              {t('settings.transfer')}
            </button>
          </div>
        </div>
      )}
      <p class="muted small">{t('settings.securityNote')}</p>
    </section>
  );
}

function Members() {
  const store = useStore();
  const { data, me, lead, admin } = useLead();
  const team = data.team!;
  const members = activeMembers(data);
  const leadsFull = members.filter((m) => m.role === 'lead').length >= MAX_LEADS;
  const adminCount = members.filter((m) => m.role === 'admin').length;
  const [f, setF] = useState({ name: '', login: '', password: '', role: 'member' as Role });
  const serverAdmin = useServerAdmin();
  const [accessVersion, setAccessVersion] = useState(0);
  const { accounts, reload: reloadAccounts } = useAccounts(serverAdmin, accessVersion);
  const privileged = (m: Member) => isManagerRole(m.role);
  /** Хто що може редагувати — дзеркало authorize(), щоб не показувати заборонені дії. */
  const canEdit = (m: Member) => admin || (lead && (!privileged(m) || m.userId === me));
  const canChangeRole = (m: Member) =>
    admin ? !(m.role === 'admin' && adminCount === 1) : lead && !privileged(m);
  const canRemove = (m: Member) =>
    m.userId !== me && (admin ? !(m.role === 'admin' && adminCount === 1) : lead && !privileged(m));
  const roleOptions = (current: Role) =>
    (admin ? (['admin', 'lead', 'member', 'viewer'] as Role[]) : (['member', 'viewer'] as Role[])).map(
      (r) => (
        <option key={r} value={r} disabled={r === 'lead' && current !== 'lead' && leadsFull}>
          {t(`role.${r}`)}
          {r === 'lead' && current !== 'lead' && leadsFull
            ? ` (${t('member.leadsFull', { max: MAX_LEADS })})`
            : ''}
        </option>
      ),
    );
  const upd = (userId: string, patch: Record<string, unknown>) =>
    store.dispatch({ type: 'team.member.update', entity: team.id, payload: { userId, ...patch } });
  return (
    <section class="panel">
      <p class="muted small">{t('settings.rolesHint', { max: MAX_LEADS })}</p>
      <div class="scroll-x">
        <table class="simple-table">
          <thead>
            <tr>
              <th>{t('member.name')}</th>
              <th>{t('member.login')}</th>
              <th>{t('member.role')}</th>
              <th>{t('member.capacity')}</th>
              <th>{t('member.color')}</th>
              {serverAdmin && <th>{t('sync.srv.password')}</th>}
              <th />
            </tr>
          </thead>
          <tbody>
            {members.map((m) => (
              <tr key={m.userId}>
                <td>
                  <span class="row">
                    <Avatar member={m} /> {m.name}
                  </span>
                </td>
                <td class="muted">@{m.userId}</td>
                <td>
                  {canChangeRole(m) ? (
                    <select
                      value={m.role}
                      aria-label={t('member.role')}
                      onChange={(e) => upd(m.userId, { role: (e.target as HTMLSelectElement).value })}
                    >
                      {roleOptions(m.role)}
                    </select>
                  ) : (
                    <span class={privileged(m) ? 'badge' : ''}>{t(`role.${m.role}`)}</span>
                  )}
                </td>
                <td>
                  <input
                    type="number"
                    min="0"
                    style={{ width: '5rem' }}
                    disabled={!canEdit(m)}
                    value={m.capacityHoursPerWeek || ''}
                    placeholder="—"
                    aria-label={t('member.capacity')}
                    onChange={(e) =>
                      upd(m.userId, {
                        capacityHoursPerWeek: Math.max(0, Number((e.target as HTMLInputElement).value) || 0),
                      })
                    }
                  />
                </td>
                <td>
                  <input
                    type="color"
                    value={m.color}
                    disabled={!canEdit(m)}
                    aria-label={t('member.color')}
                    onChange={(e) => upd(m.userId, { color: (e.target as HTMLInputElement).value })}
                  />
                </td>
                {serverAdmin && (
                  <td>
                    <PasswordCell
                      member={m}
                      account={accounts?.get(m.userId)}
                      loaded={!!accounts}
                      onChanged={reloadAccounts}
                    />
                  </td>
                )}
                <td>
                  {canRemove(m) && (
                    <button
                      class="btn btn--sm btn--ghost"
                      onClick={() =>
                        confirm(t('member.confirmRemove', { name: m.name })) &&
                        store.dispatch({
                          type: 'team.member.remove',
                          entity: team.id,
                          payload: { userId: m.userId },
                        }).length > 0 &&
                        // Людину прибрали з команди — закриваємо й доступ до сервера (якщо він є)
                        void services.sync
                          ?.serverApi()
                          ?.deleteAccount(m.userId)
                          .catch(() => undefined)
                      }
                    >
                      {t('action.remove')}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {lead && (
        <form
          class={serverAdmin ? 'form grid4' : 'form grid3'}
          onSubmit={async (e) => {
            e.preventDefault();
            if (serverAdmin && f.password && f.password.length < 8)
              return store.toast(t('sync.srv.shortPassword'), 'error');
            const userId = addMember(store, { name: f.name, login: f.login, role: f.role });
            if (!userId) return;
            setF({ ...f, name: '', login: '', password: '' });
            // Підключені до сервера: доступ створюється одразу (пароль — свій або згенерований)
            if (!serverAdmin) return;
            try {
              await issueAccess(userId, f.role === 'admin', f.password);
              setAccessVersion((v) => v + 1);
            } catch (err) {
              store.toast(syncErrorText(err), 'error');
            }
          }}
        >
          <input
            placeholder={t('member.name')}
            aria-label={t('member.name')}
            value={f.name}
            onInput={(e) => setF({ ...f, name: (e.target as HTMLInputElement).value })}
          />
          <input
            placeholder={f.name.trim() ? freeUserId(data, f.name) : t('member.loginGh')}
            aria-label={t('member.login')}
            title={t('onb.loginHint')}
            value={f.login}
            onInput={(e) => setF({ ...f, login: (e.target as HTMLInputElement).value })}
          />
          {serverAdmin && (
            <input
              type="text"
              autocomplete="off"
              placeholder={t('member.passwordAuto')}
              aria-label={t('sync.srv.password')}
              title={t('member.passwordAutoHint')}
              value={f.password}
              onInput={(e) => setF({ ...f, password: (e.target as HTMLInputElement).value })}
            />
          )}
          <select
            value={f.role}
            aria-label={t('member.role')}
            onChange={(e) => setF({ ...f, role: (e.target as HTMLSelectElement).value as Role })}
          >
            {roleOptions('member')}
          </select>
          <button class="btn btn--primary">{t('member.add')}</button>
        </form>
      )}
    </section>
  );
}

const CATEGORIES: StatusCategory[] = ['proposed', 'backlog', 'todo', 'doing', 'review', 'done'];

function Workflow() {
  const store = useStore();
  const { data, lead } = useLead();
  const team = data.team!;
  const wf = team.settings.workflow;
  const save = (workflow: WorkflowStatus[], transitions = team.settings.transitions) =>
    store.dispatch({
      type: 'team.update',
      entity: team.id,
      payload: { settings: { workflow, transitions } },
    });
  const inUse = (id: string) => Object.values(data.tasks).some((x) => !x.deleted && x.status === id);
  const move = (i: number, d: number) => {
    const n = [...wf];
    const [x] = n.splice(i, 1);
    n.splice(i + d, 0, x!);
    save(n);
  };
  const toggleTransition = (from: string, to: string) => {
    const tr = { ...team.settings.transitions };
    const cur = tr[from] ?? wf.map((w) => w.id);
    tr[from] = cur.includes(to) ? cur.filter((x) => x !== to) : [...cur, to];
    if (tr[from]!.length === wf.length) delete tr[from];
    save(wf, tr);
  };
  return (
    <section class="panel">
      <p class="muted small">{t('workflow.hint')}</p>
      <div class="scroll-x">
        <table class="simple-table">
          <thead>
            <tr>
              <th>{t('workflow.name')}</th>
              <th>{t('workflow.category')}</th>
              <th>{t('workflow.wip')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {wf.map((w, i) => (
              <tr key={w.id}>
                <td>
                  <input
                    value={w.name}
                    disabled={!lead}
                    aria-label={t('workflow.name')}
                    onChange={(e) =>
                      save(
                        wf.map((x) =>
                          x.id === w.id
                            ? { ...x, name: (e.target as HTMLInputElement).value.slice(0, 40) || x.name }
                            : x,
                        ),
                      )
                    }
                  />
                </td>
                <td>
                  <select
                    value={w.category}
                    disabled={!lead}
                    aria-label={t('workflow.category')}
                    onChange={(e) =>
                      save(
                        wf.map((x) =>
                          x.id === w.id
                            ? { ...x, category: (e.target as HTMLSelectElement).value as StatusCategory }
                            : x,
                        ),
                      )
                    }
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {t(`category.${c}`)}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <input
                    type="number"
                    min="0"
                    style={{ width: '4.5rem' }}
                    disabled={!lead}
                    value={w.wipLimit ?? ''}
                    aria-label={t('workflow.wip')}
                    onChange={(e) => {
                      const v = Number((e.target as HTMLInputElement).value);
                      save(wf.map((x) => (x.id === w.id ? { ...x, wipLimit: v > 0 ? v : undefined } : x)));
                    }}
                  />
                </td>
                <td class="td-actions">
                  <div class="row">
                    {lead && (
                      <>
                        <button
                          class="icon-btn icon-btn--sm"
                          disabled={i === 0}
                          onClick={() => move(i, -1)}
                          aria-label={t('action.up')}
                        >
                          ↑
                        </button>
                        <button
                          class="icon-btn icon-btn--sm"
                          disabled={i === wf.length - 1}
                          onClick={() => move(i, 1)}
                          aria-label={t('action.down')}
                        >
                          ↓
                        </button>
                        <button
                          class="btn btn--sm btn--ghost"
                          disabled={inUse(w.id) || wf.length <= 2}
                          title={inUse(w.id) ? t('workflow.inUse') : ''}
                          onClick={() => save(wf.filter((x) => x.id !== w.id))}
                        >
                          {t('action.remove')}
                        </button>
                      </>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {lead && (
        <button
          class="btn"
          onClick={() => {
            const name = prompt(t('workflow.newName'));
            if (name?.trim()) {
              const id =
                slugify(name).replace(/[^a-z0-9_-]/g, '_') + '_' + Math.random().toString(36).slice(2, 6);
              const doneIdx = wf.findIndex((w) => w.category === 'done');
              const n = [...wf];
              n.splice(doneIdx < 0 ? n.length : doneIdx, 0, {
                id,
                name: name.trim().slice(0, 40),
                category: 'doing',
              });
              save(n);
            }
          }}
        >
          {t('workflow.add')}
        </button>
      )}
      <h3 class="section-title">{t('workflow.transitions')}</h3>
      <p class="muted small">{t('workflow.transitionsHint')}</p>
      <div class="scroll-x">
        <table class="simple-table matrix">
          <thead>
            <tr>
              <th>
                {t('workflow.from')} ↓ / {t('workflow.to')} →
              </th>
              {wf.map((w) => (
                <th key={w.id}>{w.name}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {wf.map((from) => (
              <tr key={from.id}>
                <th>{from.name}</th>
                {wf.map((to) => (
                  <td key={to.id}>
                    {from.id === to.id ? (
                      '—'
                    ) : (
                      <input
                        type="checkbox"
                        disabled={!lead}
                        aria-label={`${from.name} → ${to.name}`}
                        checked={
                          !team.settings.transitions[from.id] ||
                          team.settings.transitions[from.id]!.includes(to.id)
                        }
                        onChange={() => toggleTransition(from.id, to.id)}
                      />
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Projects() {
  const store = useStore();
  const { data, lead } = useLead();
  const [name, setName] = useState('');
  const [color, setColor] = useState('#6366f1');
  return (
    <section class="panel">
      <p class="muted small">{t('project.hint')}</p>
      <ul class="plain">
        {projectList(data).map((p) => (
          <li key={p.id} class="row">
            <input
              type="color"
              value={p.color}
              disabled={!lead}
              aria-label={t('member.color')}
              onChange={(e) =>
                store.dispatch({
                  type: 'project.update',
                  entity: p.id,
                  payload: { color: (e.target as HTMLInputElement).value },
                })
              }
            />
            <input
              value={p.name}
              disabled={!lead}
              aria-label={t('project.name')}
              onChange={(e) => {
                const v = (e.target as HTMLInputElement).value.trim();
                if (v)
                  store.dispatch({
                    type: 'project.update',
                    entity: p.id,
                    payload: { name: v.slice(0, 100) },
                  });
              }}
            />
            {p.archived && <span class="badge">{t('project.archived')}</span>}
            {lead && (
              <button
                class="btn btn--sm btn--ghost"
                onClick={() =>
                  store.dispatch({ type: 'project.update', entity: p.id, payload: { archived: !p.archived } })
                }
              >
                {p.archived ? t('project.unarchive') : t('project.archive')}
              </button>
            )}
            <a class="btn btn--sm btn--ghost" href={`#/p/${p.id}/board`}>
              {t('view.board')}
            </a>
          </li>
        ))}
      </ul>
      {lead && (
        <form
          class="row"
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return;
            store.dispatch({
              type: 'project.create',
              entity: ulid(),
              payload: { name: name.trim().slice(0, 100), color },
            });
            setName('');
          }}
        >
          <input
            type="color"
            value={color}
            aria-label={t('member.color')}
            onInput={(e) => setColor((e.target as HTMLInputElement).value)}
          />
          <input
            placeholder={t('project.name')}
            aria-label={t('project.name')}
            value={name}
            onInput={(e) => setName((e.target as HTMLInputElement).value)}
          />
          <button class="btn btn--primary">{t('project.new')}</button>
        </form>
      )}
    </section>
  );
}

function Templates() {
  const store = useStore();
  const { data, lead } = useLead();
  const list = Object.values(data.templates);
  const [edit, setEdit] = useState<{
    id: string;
    name: string;
    title: string;
    descriptionMd: string;
    labels: string[];
    checklist: string;
    estimate: { unit: 'h' | 'pt'; value: number } | null;
  } | null>(null);
  if (!lead) return <p class="muted">{t('perm.leadOnly')}</p>;
  return (
    <section class="panel">
      <p class="muted small">{t('template.hint')}</p>
      <ul class="plain">
        {list.map((tp) => (
          <li key={tp.id} class="row">
            <strong>{tp.name}</strong>
            <span class="row__spacer" />
            <button
              class="btn btn--sm"
              onClick={() =>
                setEdit({
                  id: tp.id,
                  name: tp.name,
                  title: tp.task.title ?? '',
                  descriptionMd: tp.task.descriptionMd ?? '',
                  labels: tp.task.labels ?? [],
                  checklist: (tp.task.checklist ?? []).join('\n'),
                  estimate: tp.task.estimate ?? null,
                })
              }
            >
              {t('action.edit')}
            </button>
            <button
              class="btn btn--sm btn--ghost"
              onClick={() => store.dispatch({ type: 'template.delete', entity: tp.id, payload: {} })}
            >
              {t('action.remove')}
            </button>
          </li>
        ))}
      </ul>
      {edit ? (
        <form
          class="form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!edit.name.trim()) return;
            store.dispatch({
              type: 'template.upsert',
              entity: edit.id,
              payload: {
                name: edit.name.trim().slice(0, 100),
                task: {
                  title: edit.title,
                  descriptionMd: edit.descriptionMd,
                  labels: edit.labels,
                  estimate: edit.estimate,
                  checklist: edit.checklist
                    .split('\n')
                    .map((x) => x.trim())
                    .filter(Boolean)
                    .slice(0, 50),
                },
              },
            });
            setEdit(null);
          }}
        >
          <label class="field">
            <span class="field__label">{t('template.name')}</span>
            <input
              required
              value={edit.name}
              onInput={(e) => setEdit({ ...edit, name: (e.target as HTMLInputElement).value })}
            />
          </label>
          <label class="field">
            <span class="field__label">{t('task.title')}</span>
            <input
              value={edit.title}
              onInput={(e) => setEdit({ ...edit, title: (e.target as HTMLInputElement).value })}
            />
          </label>
          <label class="field">
            <span class="field__label">{t('task.description')}</span>
            <textarea
              class="textarea"
              rows={3}
              value={edit.descriptionMd}
              onInput={(e) => setEdit({ ...edit, descriptionMd: (e.target as HTMLTextAreaElement).value })}
            />
          </label>
          <label class="field">
            <span class="field__label">{t('task.labels')}</span>
            <LabelsInput
              labels={edit.labels}
              disabled={false}
              onChange={(labels) => setEdit({ ...edit, labels })}
            />
          </label>
          <label class="field">
            <span class="field__label">{t('task.estimate')}</span>
            <EstimateInput
              task={{ estimate: edit.estimate }}
              disabled={false}
              onChange={(estimate) => setEdit({ ...edit, estimate })}
            />
          </label>
          <label class="field">
            <span class="field__label">{t('template.checklist')}</span>
            <textarea
              class="textarea"
              rows={4}
              value={edit.checklist}
              onInput={(e) => setEdit({ ...edit, checklist: (e.target as HTMLTextAreaElement).value })}
            />
          </label>
          <div class="row">
            <button class="btn btn--primary">{t('action.save')}</button>
            <button type="button" class="btn btn--ghost" onClick={() => setEdit(null)}>
              {t('action.cancel')}
            </button>
          </div>
        </form>
      ) : (
        <button
          class="btn"
          onClick={() =>
            setEdit({
              id: ulid(),
              name: '',
              title: '',
              descriptionMd: '',
              labels: [],
              checklist: '',
              estimate: null,
            })
          }
        >
          {t('template.new')}
        </button>
      )}
    </section>
  );
}

function SyncTab() {
  return (
    <section class="panel">
      <SyncSetup />
    </section>
  );
}

function DataTab() {
  const store = useStore();
  const data = useApp((s) => s.data);
  const [replace, setReplace] = useState(false);
  return (
    <section class="panel form">
      <div class="row wrap">
        <button class="btn" onClick={() => exportJson(store)}>
          {t('data.exportJson')}
        </button>
        <button class="btn" onClick={() => exportCsv(store)}>
          {t('data.exportCsv')}
        </button>
      </div>
      <div class="field">
        <span class="field__label">{t('data.import')}</span>
        <label class="check">
          <input
            type="checkbox"
            checked={replace}
            onChange={(e) => setReplace((e.target as HTMLInputElement).checked)}
          />
          {t('data.replace')}
        </label>
        <input
          type="file"
          accept="application/json,.json"
          aria-label={t('data.import')}
          onChange={async (e) => {
            const f = (e.target as HTMLInputElement).files?.[0];
            if (f && (!replace || confirm(t('data.confirmReplace')))) await importFile(store, f, replace);
          }}
        />
      </div>
      <p class="muted small">
        {t('data.stats', { events: store.allEvents().length, tasks: Object.keys(data.tasks).length })}
      </p>
      <details class="help">
        <summary>
          {t('data.audit')} ({data.rejected.length})
        </summary>
        <p class="muted small">{t('data.auditHint')}</p>
        <ul class="plain small">
          {[...data.rejected]
            .reverse()
            .slice(0, 100)
            .map((r) => (
              <li key={r.eventId}>
                <code>{r.type}</code> @{r.actor}: {r.reason}
              </li>
            ))}
        </ul>
      </details>
      <button
        class="btn btn--danger"
        onClick={async () => {
          if (confirm(t('data.confirmWipe'))) {
            const { services } = await import('../../app/services');
            await services.sync?.disconnect(true);
            await store.resetWith([]);
            location.hash = '#/';
            location.reload();
          }
        }}
      >
        {t('data.wipe')}
      </button>
    </section>
  );
}
