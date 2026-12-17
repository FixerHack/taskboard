// Паролі учасників на сервері TaskBoard (бачить лише Admin): колонка «Пароль» у «Учасники».
import { useEffect, useState } from 'preact/hooks';
import { useApp, useStore } from '../../app/context';
import { services } from '../../app/services';
import type { Account } from '../../sync/server';
import type { Member } from '../../domain/types';
import { t } from '../../i18n';
import { syncErrorText } from './SyncSetup';

/** Пароль, який легко продиктувати: без схожих символів (0/O, 1/l). */
export function tempPassword(): string {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  const b = new Uint8Array(10);
  crypto.getRandomValues(b);
  const s = [...b].map((x) => abc[x % abc.length]).join('');
  return `${s.slice(0, 5)}-${s.slice(5)}`;
}

/** Чи може поточна людина керувати доступами (Admin, підключений до сервера). */
export function useServerAdmin(): boolean {
  const sync = useApp((s) => s.sync);
  const cfg = services.sync?.config;
  return cfg?.kind === 'server' && cfg.admin && !!services.sync?.serverApi() && sync.status !== 'auth';
}

/** Задає пароль (свій або згенерований) — постійний; людина може змінити його сама. */
export async function issueAccess(login: string, admin: boolean, password = ''): Promise<string> {
  const pw = password || tempPassword();
  await services.sync!.serverApi()!.setAccount(login, pw, admin);
  return pw;
}

/** Акаунти на сервері; version — щоб перечитати після змін. */
export function useAccounts(enabled: boolean, version: number) {
  const [accounts, setAccounts] = useState<Map<string, Account> | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    void services.sync
      ?.serverApi()
      ?.accounts()
      .then((list) => alive && setAccounts(new Map(list.map((a) => [a.login, a]))))
      .catch(() => alive && setAccounts(new Map()));
    return () => {
      alive = false;
    };
  }, [enabled, version, tick]);
  return { accounts, reload: () => setTick((x) => x + 1) };
}

export function PasswordCell({
  member,
  account,
  loaded,
  onChanged,
}: {
  member: Member;
  account: Account | undefined;
  loaded: boolean;
  onChanged: () => void;
}) {
  const store = useStore();
  const [busy, setBusy] = useState(false);
  const cfg = services.sync?.config;
  const self = cfg?.kind === 'server' && member.userId === cfg.login;
  if (!loaded) return <span class="muted">…</span>;

  const regenerate = async () => {
    if (account && !confirm(t('access.confirmReset', { name: member.name }))) return;
    setBusy(true);
    try {
      await issueAccess(member.userId, member.role === 'admin');
      onChanged();
    } catch (e) {
      store.toast(syncErrorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const copy = (password: string) =>
    void navigator.clipboard
      ?.writeText(t('access.message', { login: member.userId, password, url: location.href.split('#')[0]! }))
      .then(() => store.toast(t('access.copied')));

  return (
    <span class="row nowrap">
      {account?.password ? (
        <>
          <code class="pw">{account.password}</code>
          <button
            class="btn btn--sm btn--ghost"
            title={t('access.copyMessage')}
            onClick={() => copy(account.password!)}
          >
            {t('access.copy')}
          </button>
        </>
      ) : (
        <span class="muted">{account ? t('access.hidden') : t('access.none')}</span>
      )}
      {self ? (
        !account?.password && <span class="muted small">{t('access.selfHint')}</span>
      ) : (
        <button class="btn btn--sm btn--ghost" disabled={busy} onClick={regenerate}>
          {account ? t('access.reset') : t('access.create')}
        </button>
      )}
    </span>
  );
}
