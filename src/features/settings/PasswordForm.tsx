// Зміна власного пароля на сервері TaskBoard (і обовʼязкова — після тимчасового пароля).
import { useState } from 'preact/hooks';
import { services } from '../../app/services';
import { t } from '../../i18n';
import { syncErrorText } from './SyncSetup';

export function PasswordForm({ onDone }: { onDone?: () => void }) {
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e: Event) => {
    e.preventDefault();
    setError('');
    if (a.length < 8) return setError(t('sync.srv.shortPassword'));
    if (a !== b) return setError(t('sync.srv.mismatch'));
    const cfg = services.sync?.config;
    const api = services.sync?.serverApi();
    if (!api || cfg?.kind !== 'server') return;
    setBusy(true);
    try {
      const token = await api.changePassword(cfg.login, a);
      await services.sync!.updateServerSession(token, false);
      setA('');
      setB('');
      onDone?.();
    } catch (err) {
      setError(syncErrorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form class="form" onSubmit={submit}>
      <label class="field">
        <span class="field__label">{t('sync.srv.newPassword')}</span>
        <input
          required
          type="password"
          minLength={8}
          autocomplete="new-password"
          value={a}
          onInput={(e) => setA((e.target as HTMLInputElement).value)}
        />
      </label>
      <label class="field">
        <span class="field__label">{t('sync.srv.repeatPassword')}</span>
        <input
          required
          type="password"
          minLength={8}
          autocomplete="new-password"
          value={b}
          onInput={(e) => setB((e.target as HTMLInputElement).value)}
        />
      </label>
      {error && (
        <p class="text-danger" role="alert">
          {error}
        </p>
      )}
      <button class="btn btn--primary" disabled={busy}>
        {busy ? t('common.loading') : t('sync.srv.savePassword')}
      </button>
    </form>
  );
}
