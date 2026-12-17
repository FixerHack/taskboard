// Доступ до сервера TaskBoard (для Admin): у кого є акаунт, тимчасові паролі, скидання, видалення.
import { useEffect, useState } from 'preact/hooks';
import { useApp, useStore } from '../../app/context';
import { services } from '../../app/services';
import { fmtRelative } from '../../app/format';
import { activeMembers } from '../../app/selectors';
import type { Account } from '../../sync/server';
import { t } from '../../i18n';
import { syncErrorText } from './SyncSetup';

/** Тимчасовий пароль, який легко продиктувати: без схожих символів (0/O, 1/l). */
export function tempPassword(): string {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  const b = new Uint8Array(10);
  crypto.getRandomValues(b);
  const s = [...b].map((x) => abc[x % abc.length]).join('');
  return `${s.slice(0, 5)}-${s.slice(5)}`;
}

export type Issued = { login: string; password: string };

/** Доступ до сервера: чи може поточна людина видавати доступи (Admin, підключений до сервера). */
export function useServerAdmin(): boolean {
  const sync = useApp((s) => s.sync);
  const cfg = services.sync?.config;
  return cfg?.kind === 'server' && cfg.admin && !!services.sync?.serverApi() && sync.status !== 'auth';
}

/** Створює доступ: заданий пароль або згенерований тимчасовий. Людина змінить його при першому вході. */
export async function issueAccess(login: string, admin: boolean, password = ''): Promise<Issued> {
  const pw = password || tempPassword();
  await services.sync!.serverApi()!.setAccount(login, pw, admin);
  return { login, password: pw };
}

export function AccessPanel({
  issued,
  onIssued,
  version = 0,
}: {
  issued: Issued | null;
  onIssued: (x: Issued) => void;
  version?: number;
}) {
  const store = useStore();
  const data = useApp((s) => s.data);
  const cfg = services.sync?.config;
  const api = services.sync?.serverApi();
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [error, setError] = useState('');
  const enabled = useServerAdmin();

  const reload = () =>
    api
      ?.accounts()
      .then(setAccounts)
      .catch((e) => setError(syncErrorText(e)));
  useEffect(() => {
    if (enabled) void reload();
  }, [enabled, version]);
  if (!enabled || cfg?.kind !== 'server') return null;

  const byLogin = new Map((accounts ?? []).map((a) => [a.login, a]));
  const issue = async (login: string, admin: boolean) => {
    setError('');
    try {
      onIssued(await issueAccess(login, admin));
      await reload();
    } catch (e) {
      setError(syncErrorText(e));
    }
  };

  return (
    <section class="panel">
      <h3 class="section-title">{t('access.title')}</h3>
      <p class="muted small">{t('access.hint')}</p>
      {issued && (
        <div class="panel" role="status">
          <p>{t('access.issued', { login: issued.login })}</p>
          <p>
            <code class="big">{issued.password}</code>{' '}
            <button
              class="btn btn--sm"
              onClick={() =>
                void navigator.clipboard
                  ?.writeText(
                    t('access.message', {
                      login: issued.login,
                      password: issued.password,
                      url: location.href.split('#')[0]!,
                    }),
                  )
                  .then(() => store.toast(t('access.copied')))
              }
            >
              {t('access.copyMessage')}
            </button>
          </p>
          <p class="muted small">{t('access.issuedHint')}</p>
        </div>
      )}
      <div class="scroll-x">
        <table class="table">
          <thead>
            <tr>
              <th>{t('member.name')}</th>
              <th>{t('access.status')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {activeMembers(data).map((m) => {
              const acc = byLogin.get(m.userId);
              const self = m.userId === cfg.login;
              return (
                <tr key={m.userId}>
                  <td>
                    {m.name} <span class="muted">@{m.userId}</span>
                  </td>
                  <td>
                    {!accounts
                      ? '…'
                      : !acc
                        ? t('access.none')
                        : acc.mustChange
                          ? t('access.temporary')
                          : acc.lastSeen
                            ? t('access.active', { when: fmtRelative(acc.lastSeen) })
                            : t('access.ready')}
                  </td>
                  <td class="td-actions">
                    {!self && accounts && (
                      <div class="row">
                        <button
                          class="btn btn--sm"
                          onClick={() =>
                            (!acc || confirm(t('access.confirmReset', { name: m.name }))) &&
                            void issue(m.userId, m.role === 'admin')
                          }
                        >
                          {acc ? t('access.reset') : t('access.create')}
                        </button>
                        {acc && (
                          <button
                            class="btn btn--sm btn--ghost"
                            onClick={async () => {
                              if (!confirm(t('access.confirmRevoke', { name: m.name }))) return;
                              await api!.deleteAccount(m.userId).catch((e) => setError(syncErrorText(e)));
                              await reload();
                            }}
                          >
                            {t('access.revoke')}
                          </button>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {error && (
        <p class="text-danger" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
