// Екран підключення до GitHub-репозиторію: репо, гілка, fine-grained токен, перевірка прав.
import { useEffect, useState } from 'preact/hooks';
import { useApp, useStore } from '../../app/context';
import { services } from '../../app/services';
import { fmtRelative } from '../../app/format';
import type { StoredSyncConfig } from '../../sync/manager';
import { t } from '../../i18n';

export function SyncSetup() {
  const store = useStore();
  const sync = useApp((s) => s.sync);
  const [cfg, setCfg] = useState<StoredSyncConfig | null>(null);
  const [repo, setRepo] = useState('');
  const [branch, setBranch] = useState('data');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const a = services.sync?.adapter;
    if (a) setCfg({ ...a.cfg, login: store.state.me ?? '' });
  }, [sync.status]);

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

  if (cfg && sync.status !== 'local') {
    return (
      <div class="panel">
        <p>
          {t('sync.connectedTo')}{' '}
          <strong>
            {cfg.owner}/{cfg.repo}
          </strong>{' '}
          ({t('sync.branch')} <code>{cfg.branch}</code>) {t('sync.as')} <strong>@{cfg.login}</strong>
        </p>
        <p class="muted small">
          {t(`sync.status.${sync.status}`)}
          {sync.lastSyncAt ? ` · ${fmtRelative(sync.lastSyncAt)}` : ''}
          {sync.pending ? ` · ${t('sync.pending', { n: sync.pending })}` : ''}
          {sync.message ? ` · ${sync.message}` : ''}
        </p>
        <div class="row">
          <button class="btn" onClick={() => void services.sync?.syncNow()}>
            {t('sync.now')}
          </button>
          <button
            class="btn btn--danger"
            onClick={async () => {
              if (confirm(t('sync.confirmDisconnect'))) {
                await services.sync?.disconnect(true);
                setCfg(null);
              }
            }}
          >
            {t('sync.disconnect')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <form class="form" onSubmit={connect}>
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
