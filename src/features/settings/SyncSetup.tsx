// Підключення синхронізації: Google Таблиці (за замовчуванням) або GitHub-репозиторій.
import { useEffect, useState } from 'preact/hooks';
import { useApp, useStore } from '../../app/context';
import { services } from '../../app/services';
import { fmtRelative } from '../../app/format';
import { t } from '../../i18n';
import { SyncError } from '../../sync/adapter';
import { CLIENT_ID_RE, defaultClientId, redirectUri, signInWithGoogle } from '../../sync/googleAuth';
import { createSpreadsheet, fetchGoogleEmail, parseSpreadsheetId } from '../../sync/sheets';

const CLIENT_KEY = 'googleClientId';

/** Зрозуміле повідомлення для помилок входу/доступу. */
function syncErrorText(err: unknown): string {
  const e = err as Error;
  const code = e?.message ?? String(err);
  if (code === 'popup-blocked') return t('sync.g.popupBlocked');
  if (code === 'access_denied') return t('sync.g.cancelled');
  if (code === 'scope-denied') return t('sync.g.scopeDenied');
  if (code === 'login-taken') return t('sync.g.loginTaken');
  if (code === 'sign-in-timeout') return t('sync.g.timeout');
  if (err instanceof SyncError && (err.status === 403 || err.status === 404)) return t('sync.g.noAccess');
  return code;
}

export function SyncSetup() {
  const sync = useApp((s) => s.sync);
  const [, force] = useState(0);
  useEffect(() => force((n) => n + 1), [sync.status]);
  const cfg = services.sync?.config;
  if (cfg && sync.status !== 'local')
    return cfg.kind === 'sheets' ? <SheetsConnected /> : <GitHubConnected />;
  return <ConnectForm />;
}

function ConnectForm() {
  const [kind, setKind] = useState<'sheets' | 'github'>('sheets');
  return (
    <div class="form">
      <div class="seg" role="tablist" aria-label={t('sync.storage')}>
        {(['sheets', 'github'] as const).map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={kind === k}
            class={kind === k ? 'is-active' : ''}
            onClick={() => setKind(k)}
          >
            {t(k === 'sheets' ? 'sync.g.title' : 'sync.gh.title')}
          </button>
        ))}
      </div>
      {kind === 'sheets' ? <SheetsForm /> : <GitHubForm />}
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
  if (cfg.kind === 'sheets') return null;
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
