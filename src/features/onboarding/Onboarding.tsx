// Онбординг у 3 кроки: команда → люди → перша задача.
// Альтернативи: демо-дані, підключення до наявної команди (Google Таблиця або GitHub), імпорт JSON.
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { useApp, useStore } from '../../app/context';
import { navigate } from '../../app/router';
import { slugify } from '../../app/format';
import { activeMembers } from '../../app/selectors';
import { createTaskDraft } from '../../app/actions';
import { MEMBER_COLORS, firstStatusOf } from '../../domain/defaults';
import { addMember, freeUserId } from '../../app/members';
import { generateDemo } from '../../domain/demo';
import { ulid } from '../../domain/ulid';
import { t } from '../../i18n';
import { importFile } from '../settings/dataTransfer';
import { SyncSetup } from '../settings/SyncSetup';
import { services } from '../../app/services';
import type { SheetTab } from '../../sync/sheets';

export function Onboarding() {
  const team = useApp((s) => s.data.team);
  const me = useApp((s) => s.me);
  const step = useApp((s) => s.onboarding);
  if (team && (!me || !team.members[me]?.active)) return <WhoAreYou />;
  if (!team) return <Step1 />;
  if (step === 2) return <Step2 />;
  return <Step3 />;
}

function Frame({ step, children }: { step: number | null; children: ComponentChildren }) {
  return (
    <div class="onboarding">
      <div class="onboarding__card">
        <div class="onboarding__brand">
          <img src={`${import.meta.env.BASE_URL}icon.svg`} width="36" height="36" alt="" />
          <h1>TaskBoard</h1>
        </div>
        {step !== null && (
          <ol class="steps" aria-label={t('onb.progress')}>
            {[1, 2, 3].map((n) => (
              <li
                key={n}
                class={n === step ? 'is-active' : n < step ? 'is-done' : ''}
                aria-current={n === step ? 'step' : undefined}
              >
                {t(`onb.step${n}`)}
              </li>
            ))}
          </ol>
        )}
        {children}
      </div>
    </div>
  );
}

function Step1() {
  const store = useStore();
  const [teamName, setTeamName] = useState('');
  const [name, setName] = useState('');
  const [login, setLogin] = useState('');
  const [mode, setMode] = useState<'create' | 'join'>('create');
  const userId = slugify(login || name);

  const create = async (e: Event) => {
    e.preventDefault();
    if (!teamName.trim() || !name.trim()) return;
    await store.setMe(userId);
    store.dispatch({
      type: 'team.create',
      entity: ulid(),
      payload: { name: teamName.trim(), leadName: name.trim(), color: MEMBER_COLORS[0]! },
    });
    store.setOnboarding(2);
  };

  const demo = async () => {
    await store.resetWith(generateDemo({ tasks: 240, days: 70, leadId: 'lead' }));
    await store.setMe('lead');
    store.setOnboarding(null);
    navigate('/analytics');
  };

  return (
    <Frame step={mode === 'create' ? 1 : null}>
      <div class="seg" role="tablist">
        <button
          role="tab"
          aria-selected={mode === 'create'}
          class={mode === 'create' ? 'is-active' : ''}
          onClick={() => setMode('create')}
        >
          {t('onb.create')}
        </button>
        <button
          role="tab"
          aria-selected={mode === 'join'}
          class={mode === 'join' ? 'is-active' : ''}
          onClick={() => setMode('join')}
        >
          {t('onb.join')}
        </button>
      </div>
      {mode === 'create' ? (
        <form class="form" onSubmit={create}>
          <p class="muted">{t('onb.createHint')}</p>
          <label class="field">
            <span class="field__label">{t('onb.teamName')}</span>
            <input
              autofocus
              required
              maxLength={100}
              value={teamName}
              onInput={(e) => setTeamName((e.target as HTMLInputElement).value)}
            />
          </label>
          <label class="field">
            <span class="field__label">{t('onb.yourName')}</span>
            <input
              required
              maxLength={100}
              value={name}
              onInput={(e) => setName((e.target as HTMLInputElement).value)}
            />
          </label>
          <label class="field">
            <span class="field__label">{t('onb.yourLogin')}</span>
            <input
              value={login}
              placeholder={userId}
              onInput={(e) => setLogin((e.target as HTMLInputElement).value)}
            />
            <span class="muted small">{t('onb.loginHint')}</span>
          </label>
          <button class="btn btn--primary btn--lg">{t('onb.createTeam')}</button>
          <div class="divider">{t('common.or')}</div>
          <div class="row">
            <button type="button" class="btn" onClick={demo}>
              {t('onb.demo')}
            </button>
            <label class="btn">
              {t('data.import')}
              <input
                type="file"
                accept="application/json,.json"
                class="sr-only"
                onChange={async (e) => {
                  const f = (e.target as HTMLInputElement).files?.[0];
                  if (f) await importFile(store, f, true);
                }}
              />
            </label>
          </div>
        </form>
      ) : (
        <div>
          <p class="muted">{t('onb.joinHint')}</p>
          <SyncSetup />
          <p class="small">
            <a href={`${import.meta.env.BASE_URL}guide/worker.html`} target="_blank" rel="noopener">
              {t('onb.guide')}
            </a>
          </p>
        </div>
      )}
    </Frame>
  );
}

function WhoAreYou() {
  const store = useStore();
  const data = useApp((s) => s.data);
  const sync = useApp((s) => s.sync);
  const members = activeMembers(data);
  const sheets = services.sync?.config?.kind === 'sheets';
  // Режим Таблиць: показуємо, які логіни вже зайняті іншими Google-акаунтами
  const [tabs, setTabs] = useState<SheetTab[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (sheets) void services.sync!.sheetTabs().then(setTabs, (e) => setError(String(e?.message ?? e)));
  }, [sheets, members.length]);
  const claimOf = (userId: string) => tabs?.find((x) => x.owner === userId)?.claim ?? 'free';
  const pickable = sync.status === 'local' || sheets;
  return (
    <Frame step={null}>
      <h2>{t('onb.whoAreYou')}</h2>
      {!pickable ? (
        <p class="muted">{t('onb.notMember')}</p>
      ) : (
        <>
          <p class="muted">{sheets ? t('onb.pickYourselfSheets') : t('onb.pickYourself')}</p>
          <ul class="plain who">
            {members.map((m) => {
              const taken = sheets && claimOf(m.userId) === 'other';
              return (
                <li key={m.userId}>
                  <button
                    class="btn block"
                    disabled={taken || busy || (sheets && !tabs)}
                    onClick={async () => {
                      if (!sheets) return void store.setMe(m.userId);
                      setBusy(true);
                      setError('');
                      try {
                        await services.sync!.claimSheets(m.userId);
                      } catch (e) {
                        setError((e as Error).message === 'login-taken' ? t('sync.g.loginTaken') : String(e));
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    <span class="dot" style={{ background: m.color }} /> {m.name}{' '}
                    <span class="muted">@{m.userId}</span>
                    {taken && <span class="muted small"> · {t('onb.taken')}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
          {error && (
            <p class="text-danger" role="alert">
              {error}
            </p>
          )}
        </>
      )}
      <button
        class="btn btn--ghost btn--sm"
        onClick={async () => {
          if (confirm(t('data.confirmWipe'))) {
            await store.resetWith([]);
            location.reload();
          }
        }}
      >
        {t('data.wipe')}
      </button>
    </Frame>
  );
}

function Step2() {
  const store = useStore();
  const data = useApp((s) => s.data);
  const [name, setName] = useState('');
  const [login, setLogin] = useState('');
  const members = activeMembers(data);
  const add = (e: Event) => {
    e.preventDefault();
    if (!addMember(store, { name, login, role: 'member' })) return;
    setName('');
    setLogin('');
  };
  return (
    <Frame step={2}>
      <h2>{t('onb.addPeople')}</h2>
      <p class="muted">{t('onb.addPeopleHint')}</p>
      <ul class="plain who">
        {members.map((m) => (
          <li key={m.userId} class="row">
            <span class="dot" style={{ background: m.color }} /> {m.name}{' '}
            <span class="muted">@{m.userId}</span>
            <span class="row__spacer" />
            <span class="muted small">{t(`role.${m.role}`)}</span>
          </li>
        ))}
      </ul>
      <form class="form grid2a" onSubmit={add}>
        <input
          placeholder={t('member.name')}
          aria-label={t('member.name')}
          value={name}
          onInput={(e) => setName((e.target as HTMLInputElement).value)}
        />
        <input
          placeholder={name.trim() ? freeUserId(data, name) : t('member.login')}
          aria-label={t('member.login')}
          title={t('onb.loginHint')}
          value={login}
          onInput={(e) => setLogin((e.target as HTMLInputElement).value)}
        />
        <button class="btn">{t('action.add')}</button>
      </form>
      <div class="row row--end">
        <button class="btn btn--primary" onClick={() => store.setOnboarding(3)}>
          {t('onb.next')}
        </button>
      </div>
    </Frame>
  );
}

function Step3() {
  const store = useStore();
  const data = useApp((s) => s.data);
  const [task, setTask] = useState('');
  const finish = (e: Event) => {
    e.preventDefault();
    const pid = ulid();
    store.dispatch({
      type: 'project.create',
      entity: pid,
      // Один відділ — один внутрішній проєкт; у меню він показується як «Дошка».
      payload: { name: data.team?.name || t('onb.defaultProject'), color: '#6366f1' },
    });
    const next = store.state.data;
    if (task.trim())
      store.dispatch(
        createTaskDraft(next, {
          projectId: pid,
          title: task.trim(),
          status: firstStatusOf(next, 'todo') ?? 'todo',
        }),
      );
    store.setOnboarding(null);
    navigate(`/p/${pid}/board`);
  };
  return (
    <Frame step={3}>
      <h2>{t('onb.firstTask')}</h2>
      <form class="form" onSubmit={finish}>
        <label class="field">
          <span class="field__label">{t('onb.firstTaskTitle')}</span>
          <input
            autofocus
            value={task}
            placeholder={t('onb.firstTaskPlaceholder')}
            onInput={(e) => setTask((e.target as HTMLInputElement).value)}
          />
        </label>
        <button class="btn btn--primary btn--lg">{t('onb.finish')}</button>
      </form>
    </Frame>
  );
}
