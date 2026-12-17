// Inbox: сповіщення поточного користувача (детерміновано обчислені з журналу).

import { useApp, useStore } from '../../app/context';
import { fmtRelative } from '../../app/format';
import { t } from '../../i18n';
import { Avatar } from '../../ui/Avatar';

export function Inbox() {
  const store = useStore();
  const data = useApp((s) => s.data);
  const me = useApp((s) => s.me)!;
  const list = [...(data.notifications[me] ?? [])].reverse();
  const unread = list.filter((n) => !n.read);
  const markRead = (ids: string[]) =>
    ids.length && store.dispatch({ type: 'inbox.read', entity: me, payload: { ids: ids.slice(0, 1000) } });
  return (
    <div class="page">
      <div class="page__head">
        <h1>{t('nav.inbox')}</h1>
        {unread.length > 0 && (
          <button class="btn btn--sm" onClick={() => markRead(unread.map((n) => n.id))}>
            {t('inbox.markAll')}
          </button>
        )}
        {'Notification' in window && Notification.permission === 'default' && (
          <button class="btn btn--sm btn--ghost" onClick={() => void Notification.requestPermission()}>
            {t('inbox.enableBrowser')}
          </button>
        )}
      </div>
      {list.length === 0 && <div class="empty">{t('inbox.empty')}</div>}
      <ul class="plain inbox">
        {list.map((n) => {
          const task = n.taskId ? data.tasks[n.taskId] : null;
          return (
            <li key={n.id} class={`inbox__item ${n.read ? '' : 'is-unread'}`}>
              <Avatar
                member={data.team!.members[n.actor]}
                userId={n.actor === 'rule' ? '⚡' : n.actor}
                size={28}
              />
              <div class="inbox__body">
                <div>
                  <strong>
                    {n.actor === 'rule' ? t('inbox.rule') : (data.team!.members[n.actor]?.name ?? n.actor)}
                  </strong>{' '}
                  {t(`inbox.kind.${n.kind}`)}{' '}
                  {n.kind === 'role' && n.text && <strong>{t(`role.${n.text}`)}</strong>}
                  {task && (
                    <a href={`#/inbox?task=${task.id}`} onClick={() => !n.read && markRead([n.id])}>
                      {task.title}
                    </a>
                  )}
                </div>
                {n.text && (n.kind === 'comment' || n.kind === 'mention' || n.kind === 'rule') && (
                  <div class="muted small">{n.text}</div>
                )}
                <div class="muted small">{fmtRelative(n.ts)}</div>
              </div>
              {!n.read && (
                <button class="btn btn--sm btn--ghost" onClick={() => markRead([n.id])}>
                  {t('inbox.markRead')}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
