// Підключення синхронізації: Google Таблиці (за замовчуванням) або GitHub-репозиторій.
import { useEffect, useState } from 'preact/hooks';
import { useApp, useStore } from '../../app/context';
import { services } from '../../app/services';
import { fmtRelative } from '../../app/format';
import { t } from '../../i18n';
import { SyncError } from '../../sync/adapter';
import { CLIENT_ID_RE, defaultClientId, redirectUri, signInWithGoogle } from '../../sync/googleAuth';
import { createSpreadsheet, fetchGoogleEmail, parseSpreadsheetId } from '../../sync/sheets';
import { ServerApi, defaultServerUrl, normalizeServerUrl } from '../../sync/server';
import { PasswordForm } from './PasswordForm';

const CLIENT_KEY = 'googleClientId';

/** Зрозуміле повідомлення для помилок входу/доступу. */
export function syncErrorText(err: unknown): string {
  const e = err as Error;
  const code = e?.message ?? String(err);
  if (code === 'popup-blocked') return t('sync.g.popupBlocked');
  if (code === 'access_denied') return t('sync.g.cancelled');
  if (code === 'scope-denied') return t('sync.g.scopeDenied');
  if (code === 'login-taken') return t('sync.g.loginTaken');
  if (code === 'sign-in-timeout') return t('sync.g.timeout');
  if (code === 'wrong-password') return t('sync.srv.wrongPassword');
  if (code === 'locked') return t('sync.srv.locked');
  if (code === 'already-set-up') return t('sync.srv.alreadySetUp');
  if (err instanceof TypeError) return t('sync.srv.unreachable');
  if (err instanceof SyncError && (err.status === 403 || err.status === 404)) return t('sync.g.noAccess');
  return code;
}

export function SyncSetup() {
  const sync = useApp((s) => s.sync);
  const [, force] = useState(0);
  useEffect(() => force((n) => n + 1), [sync.status]);
  const cfg = services.sync?.config;
  if (cfg && sync.status !== 'local')
    return cfg.kind === 'sheets' ? (
      <SheetsConnected />
    ) : cfg.kind === 'server' ? (
      <ServerConnected />
    ) : (
      <GitHubConnected />
    );
  return <ConnectForm />;
}

const KIND_LABEL = { server: 'sync.srv.title', sheets: 'sync.g.title', github: 'sync.gh.title' } as const;

function ConnectForm() {
  const [kind, setKind] = useState<'server' | 'sheets' | 'github'>('server');
  return (
    <div class="form">
      <div class="seg" role="tablist" aria-label={t('sync.storage')}>
        {(['server', 'sheets', 'github'] as const).map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={kind === k}
            class={kind === k ? 'is-active' : ''}
            onClick={() => setKind(k)}
          >
            {t(KIND_LABEL[k])}
          </button>
        ))}
      </div>
      {kind === 'server' ? <ServerForm /> : kind === 'sheets' ? <SheetsForm /> : <GitHubForm />}
    </div>
  );
}

function Status() {
  const sync = useApp((s) => s.sync);
  return (
    <p class="muted small">
      {t(`sync.status.${sync.status}`)}
      {sync.lastSyncAt ? ` · ${fmtRelative(sync.lastSyncAt)}` : ''}
      {sync.pending ? ` · ${t('sync.pending', { n: sync.pending })}` : ''}
      {sync.message ? ` · ${sync.message}` : ''}
    </p>
  );
}

function DisconnectButton() {
  return (
    <button
      class="btn btn--danger"
      onClick={async () => {
        if (confirm(t('sync.confirmDisconnect'))) await services.sync?.disconnect(true);
      }}
    >
      {t('sync.disconnect')}
    </button>
  );
}

function SheetsForm() {
  const store = useStore();
  const team = useApp((s) => s.data.team);
  const me = useApp((s) => s.me);
  const [url, setUrl] = useState('');
  const [clientId, setClientId] = useState(
    () => (typeof localStorage !== 'undefined' && localStorage.getItem(CLIENT_KEY)) || defaultClientId(),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const canCreate = !!team && !!me && !!team.members[me]?.active;
  const builtIn = !!defaultClientId();

  // Вікно входу відкривається синхронно з кліку — інакше браузер його заблокує.
  const start = (mode: 'create' | 'join') => {
    setError('');
    const id = clientId.trim();
    if (!CLIENT_ID_RE.test(id)) return setError(t('sync.g.badClientId'));
    const sheetId = mode === 'join' ? parseSpreadsheetId(url) : null;
    if (mode === 'join' && !sheetId) return setError(t('sync.g.badUrl'));
    if (!builtIn) localStorage.setItem(CLIENT_KEY, id);
    const login = signInWithGoogle(id);
    setBusy(true);
    void login
      .then(async (tok) => {
        const email = await fetchGoogleEmail(tok.accessToken);
        const spreadsheetId =
          sheetId ?? (await createSpreadsheet(team?.name ?? 'TaskBoard', tok.accessToken));
        const res = await services.sync!.connectSheets({
          spreadsheetId,
          clientId: id,
          email,
          userId: canCreate ? me : null,
          accessToken: tok.accessToken,
          expiresAt: tok.expiresAt,
        });
        store.toast(t('sync.g.connected', { title: res.title }));
      })
      .catch((err) => setError(syncErrorText(err)))
      .finally(() => setBusy(false));
  };

  return (
    <div class="form">
      <p class="muted">{t('sync.g.intro')}</p>
      {canCreate && (
        <div class="field">
          <button type="button" class="btn btn--primary" disabled={busy} onClick={() => start('create')}>
            {busy ? t('common.loading') : t('sync.g.create')}
          </button>
          <span class="muted small">{t('sync.g.createHint')}</span>
        </div>
      )}
      <form
        class="field"
        onSubmit={(e) => {
          e.preventDefault();
          start('join');
        }}
      >
        <span class="field__label">{t('sync.g.url')}</span>
        <div class="row">
          <input
            required
            placeholder="https://docs.google.com/spreadsheets/d/…"
            value={url}
            aria-label={t('sync.g.url')}
            onInput={(e) => setUrl((e.target as HTMLInputElement).value)}
            autocomplete="off"
          />
          <button class={canCreate ? 'btn' : 'btn btn--primary'} disabled={busy}>
            {t('sync.connect')}
          </button>
        </div>
        <span class="muted small">{t('sync.g.urlHint')}</span>
      </form>
      <details class="help" open={!builtIn}>
        <summary>{t('sync.g.clientIdTitle')}</summary>
        <label class="field">
          <span class="field__label">Google OAuth Client ID</span>
          <input
            value={clientId}
            placeholder="123456789-abc….apps.googleusercontent.com"
            autocomplete="off"
            onInput={(e) => setClientId((e.target as HTMLInputElement).value)}
          />
        </label>
        <ol class="small">
          <li>{t('sync.g.setup1')}</li>
          <li>{t('sync.g.setup2')}</li>
          <li>
            {t('sync.g.setup3')} <code>{location.origin}</code>
          </li>
          <li>
            {t('sync.g.setup4')} <code>{redirectUri()}</code>
          </li>
          <li>{t('sync.g.setup5')}</li>
        </ol>
      </details>
      {error && (
        <p class="text-danger" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function SheetsConnected() {
  const sync = useApp((s) => s.sync);
  const me = useApp((s) => s.me);
  const [error, setError] = useState('');
  const cfg = services.sync!.config!;
  if (cfg.kind !== 'sheets') return null;
  const link = `https://docs.google.com/spreadsheets/d/${cfg.spreadsheetId}/edit`;
  return (
    <div class="panel">
      <p>
        {t('sync.g.connectedTo')}{' '}
        <a href={link} target="_blank" rel="noopener noreferrer">
          {t('sync.g.openSheet')}
        </a>{' '}
        {t('sync.as')} <strong>{cfg.userId ? `@${cfg.userId}` : '—'}</strong>{' '}
        <span class="muted">({cfg.email})</span>
      </p>
      <Status />
      {sync.status === 'auth' && <p class="text-warn">{t('sync.g.reauthHint')}</p>}
      <p class="muted small">{t('sync.g.shareHint')}</p>
      <div class="row wrap">
        {sync.status === 'auth' ? (
          <button
            class="btn btn--primary"
            onClick={() => {
              setError('');
              services.sync!.reauth().catch((err) => setError(syncErrorText(err)));
            }}
          >
            {t('sync.g.signIn')}
          </button>
        ) : (
          <button class="btn" disabled={!me} onClick={() => void services.sync?.syncNow()}>
            {t('sync.now')}
          </button>
        )}
        <button class="btn" onClick={() => void navigator.clipboard?.writeText(link)}>
          {t('sync.g.copyLink')}
        </button>
        <DisconnectButton />
      </div>
      {error && (
        <p class="text-danger" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function GitHubConnected() {
  const cfg = services.sync!.config!;
  if (cfg.kind === 'sheets' || cfg.kind === 'server') return null;
  return (
    <div class="panel">
      <p>
        {t('sync.connectedTo')}{' '}
        <strong>
          {cfg.owner}/{cfg.repo}
        </strong>{' '}
        ({t('sync.branch')} <code>{cfg.branch}</code>) {t('sync.as')} <strong>@{cfg.login}</strong>
      </p>
      <Status />
      <div class="row">
        <button class="btn" onClick={() => void services.sync?.syncNow()}>
          {t('sync.now')}
        </button>
        <DisconnectButton />
      </div>
    </div>
  );
}

function GitHubForm() {
  const store = useStore();
  const [repo, setRepo] = useState('');
  const [branch, setBranch] = useState('data');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const connect = async (e: Event) => {
    e.preventDefault();
    setError('');
    const m = repo
      .trim()
      .replace(/^https:\/\/github\.com\//, '')
      .replace(/\.git$/, '')
      .match(/^([\w.-]+)\/([\w.-]+)$/);
    if (!m) {
      setError(t('sync.badRepo'));
      return;
    }
    if (!services.sync) return;
    setBusy(true);
    try {
      const res = await services.sync.connect({
        owner: m[1]!,
        repo: m[2]!,
        branch: branch.trim() || 'data',
        token: token.trim(),
      });
      setToken('');
      store.toast(
        res.canPush ? t('sync.connected', { login: res.login }) : t('sync.readOnly', { login: res.login }),
      );
    } catch (err) {
      setError(String((err as Error).message ?? err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form class="form" onSubmit={connect}>
      <p class="muted">{t('sync.intro')}</p>
      <label class="field">
        <span class="field__label">{t('sync.repo')}</span>
        <input
          required
          placeholder="owner/team-data"
          value={repo}
          onInput={(e) => setRepo((e.target as HTMLInputElement).value)}
          autocomplete="off"
        />
        <span class="muted small">{t('sync.repoHint')}</span>
      </label>
      <label class="field">
        <span class="field__label">{t('sync.branch')}</span>
        <input value={branch} onInput={(e) => setBranch((e.target as HTMLInputElement).value)} />
      </label>
      <label class="field">
        <span class="field__label">{t('sync.token')}</span>
        <input
          required
          type="password"
          autocomplete="off"
          value={token}
          onInput={(e) => setToken((e.target as HTMLInputElement).value)}
        />
        <span class="muted small">
          {t('sync.tokenHint')}{' '}
          <a
            href="https://github.com/settings/personal-access-tokens/new"
            target="_blank"
            rel="noopener noreferrer"
          >
            github.com/settings/personal-access-tokens
          </a>
        </span>
      </label>
      <details class="help">
        <summary>{t('sync.howTo')}</summary>
        <ol>
          <li>{t('sync.step1')}</li>
          <li>{t('sync.step2')}</li>
          <li>{t('sync.step3')}</li>
          <li>{t('sync.step4')}</li>
        </ol>
      </details>
      {error && (
        <p class="text-danger" role="alert">
          {error}
        </p>
      )}
      <button class="btn btn--primary" disabled={busy}>
        {busy ? t('common.loading') : t('sync.connect')}
      </button>
    </form>
  );
}

function ServerForm() {
  const store = useStore();
  const team = useApp((s) => s.data.team);
  const me = useApp((s) => s.me);
  const builtIn = defaultServerUrl();
  const [url, setUrl] = useState(builtIn);
  const [login, setLogin] = useState(me ?? '');
  const [password, setPassword] = useState('');
  const [ready, setReady] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const base = normalizeServerUrl(url);
  const isMember = !!team && !!me && !!team.members[me]?.active;
  // Перший запуск сервера: акаунтів ще немає → Admin створює свій
  const firstRun = ready === false && isMember;

  useEffect(() => {
    setReady(null);
    if (!base) return;
    let alive = true;
    void new ServerApi(base)
      .health()
      .then((h) => alive && setReady(h.ready))
      .catch(() => alive && setReady(null));
    return () => {
      alive = false;
    };
  }, [base]);

  const submit = async (e: Event) => {
    e.preventDefault();
    setError('');
    if (!base) return setError(t('sync.srv.badUrl'));
    const who = (firstRun ? me! : login).trim().toLowerCase();
    if (!who) return setError(t('sync.srv.needLogin'));
    if (password.length < 8) return setError(t('sync.srv.shortPassword'));
    setBusy(true);
    try {
      const api = new ServerApi(base);
      const r = await api.signIn(who, password, firstRun);
      await services.sync!.connectServer({
        url: base,
        login: r.login,
        token: r.token,
        admin: r.admin,
        mustChange: r.mustChange,
      });
      setPassword('');
      store.toast(t('sync.connected', { login: r.login }));
    } catch (err) {
      setError(syncErrorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form class="form" onSubmit={submit}>
      <p class="muted">{firstRun ? t('sync.srv.firstRunIntro') : t('sync.srv.intro')}</p>
      {firstRun ? (
        <p>
          {t('sync.srv.adminLogin')} <strong>@{me}</strong>
        </p>
      ) : (
        <label class="field">
          <span class="field__label">{t('sync.srv.login')}</span>
          <input
            required
            autocomplete="username"
            autocapitalize="none"
            value={login}
            onInput={(e) => setLogin((e.target as HTMLInputElement).value)}
          />
        </label>
      )}
      <label class="field">
        <span class="field__label">{firstRun ? t('sync.srv.newPassword') : t('sync.srv.password')}</span>
        <input
          required
          type="password"
          minLength={8}
          autocomplete={firstRun ? 'new-password' : 'current-password'}
          value={password}
          onInput={(e) => setPassword((e.target as HTMLInputElement).value)}
        />
      </label>
      <details class="help" open={!builtIn}>
        <summary>{t('sync.srv.address')}</summary>
        <label class="field">
          <span class="field__label">{t('sync.srv.address')}</span>
          <input
            placeholder="https://taskboard-api.….workers.dev"
            value={url}
            autocomplete="off"
            onInput={(e) => setUrl((e.target as HTMLInputElement).value)}
          />
          <span class="muted small">{t('sync.srv.addressHint')}</span>
        </label>
      </details>
      {error && (
        <p class="text-danger" role="alert">
          {error}
        </p>
      )}
      <button class="btn btn--primary" disabled={busy}>
        {busy ? t('common.loading') : firstRun ? t('sync.srv.createAdmin') : t('sync.srv.signIn')}
      </button>
    </form>
  );
}

function ServerConnected() {
  const store = useStore();
  const sync = useApp((s) => s.sync);
  const [changing, setChanging] = useState(false);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const cfg = services.sync!.config!;
  if (cfg.kind !== 'server') return null;

  const relogin = async (e: Event) => {
    e.preventDefault();
    setError('');
    try {
      const r = await new ServerApi(cfg.url).signIn(cfg.login, password);
      setPassword('');
      await services.sync!.connectServer({
        ...cfg,
        token: r.token,
        admin: r.admin,
        mustChange: r.mustChange,
      });
    } catch (err) {
      setError(syncErrorText(err));
    }
  };

  return (
    <div class="panel">
      <p>
        {t('sync.srv.connectedTo')} <code>{new URL(cfg.url).host}</code> {t('sync.as')}{' '}
        <strong>@{cfg.login}</strong>
        {cfg.admin && <span class="muted"> · Admin</span>}
      </p>
      <Status />
      {sync.status === 'auth' ? (
        <form class="form" onSubmit={relogin}>
          <p class="text-warn">{t('sync.srv.sessionEnded')}</p>
          <label class="field">
            <span class="field__label">{t('sync.srv.password')}</span>
            <input
              required
              type="password"
              autocomplete="current-password"
              value={password}
              onInput={(e) => setPassword((e.target as HTMLInputElement).value)}
            />
          </label>
          <button class="btn btn--primary">{t('sync.srv.signIn')}</button>
        </form>
      ) : (
        <div class="row wrap">
          <button class="btn" onClick={() => void services.sync?.syncNow()}>
            {t('sync.now')}
          </button>
          <button class="btn" onClick={() => setChanging(!changing)}>
            {t('sync.srv.changePassword')}
          </button>
          <button
            class="btn btn--danger"
            onClick={async () => {
              if (!confirm(t('sync.srv.confirmSignOut'))) return;
              await services.sync
                ?.serverApi()
                ?.logout()
                .catch(() => undefined);
              await services.sync?.disconnect(true);
            }}
          >
            {t('sync.srv.signOut')}
          </button>
        </div>
      )}
      {changing && sync.status !== 'auth' && (
        <PasswordForm
          onDone={() => {
            setChanging(false);
            store.toast(t('sync.srv.passwordChanged'));
          }}
        />
      )}
      {error && (
        <p class="text-danger" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
