import { useApp } from '../../app/context';
import { fmtRelative } from '../../app/format';
import { t } from '../../i18n';
import { Icon } from '../../ui/Icon';

export function SyncIndicator() {
  const sync = useApp((s) => s.sync);
  const title =
    sync.status === 'local'
      ? t('sync.localOnly')
      : `${t(`sync.status.${sync.status}`)}${sync.lastSyncAt ? ' · ' + fmtRelative(sync.lastSyncAt) : ''}${sync.message ? ' · ' + sync.message : ''}`;
  return (
    <a href="#/settings/sync" class={`sync sync--${sync.status}`} title={title} aria-label={title}>
      <Icon name="cloud" />
      {sync.pending > 0 && sync.status !== 'local' && <span class="badge">{sync.pending}</span>}
    </a>
  );
}
