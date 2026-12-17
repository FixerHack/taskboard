// Browser Notifications (опційно): показує нові непрочитані сповіщення, що прийшли з синхронізацією.
import type { AppStore } from '../../app/store';
import { t } from '../../i18n';

export function watchNotifications(store: AppStore): void {
  let seen = new Set<string>();
  let primed = false;
  store.subscribe(() => {
    const me = store.state.me;
    if (!me) return;
    const list = store.state.data.notifications[me] ?? [];
    if (!primed) {
      seen = new Set(list.map((n) => n.id));
      primed = true;
      return;
    }
    const fresh = list.filter((n) => !n.read && !seen.has(n.id));
    for (const n of list) seen.add(n.id);
    if (
      !fresh.length ||
      !('Notification' in window) ||
      Notification.permission !== 'granted' ||
      document.visibilityState === 'visible'
    )
      return;
    const n = fresh[fresh.length - 1]!;
    const task = n.taskId ? store.state.data.tasks[n.taskId] : null;
    new Notification('TaskBoard', {
      body: `${t(`inbox.kind.${n.kind}`)}: ${task?.title ?? ''}`,
      tag: n.id,
      icon: `${import.meta.env.BASE_URL}icon.svg`,
    });
  });
}
