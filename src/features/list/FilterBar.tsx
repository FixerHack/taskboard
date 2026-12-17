// Фільтри (у query маршруту — посилання можна зберегти/поділитись) + збережені фільтри.
import { useApp, useStore } from '../../app/context';
import { setQuery, type Route } from '../../app/router';
import { activeMembers, allLabels, queryFromParams, queryToParams } from '../../app/selectors';
import { ulid } from '../../domain/ulid';
import { t } from '../../i18n';

export function FilterBar({ route }: { route: Route }) {
  const store = useStore();
  const data = useApp((s) => s.data);
  const q = route.query;
  const members = activeMembers(data);
  const labels = allLabels(data);
  const saved = Object.values(data.savedFilters);
  const sel = (key: string) => (e: Event) =>
    setQuery({ [key]: (e.target as HTMLSelectElement).value || null }, true);
  const active = ['assignee', 'label', 'priority', 'due', 'status', 'cat', 'q', 'sprint'].some((k) =>
    q.get(k),
  );
  return (
    <div class="filters" role="group" aria-label={t('filter.title')}>
      <select value={q.get('assignee') ?? ''} onChange={sel('assignee')} aria-label={t('task.assignee')}>
        <option value="">{t('filter.anyAssignee')}</option>
        <option value="none">{t('task.unassigned')}</option>
        {members.map((m) => (
          <option key={m.userId} value={m.userId}>
            {m.name}
          </option>
        ))}
      </select>
      <select value={q.get('priority') ?? ''} onChange={sel('priority')} aria-label={t('task.priority')}>
        <option value="">{t('filter.anyPriority')}</option>
        {[0, 1, 2, 3].map((p) => (
          <option key={p} value={p}>
            P{p}
          </option>
        ))}
      </select>
      <select value={q.get('label') ?? ''} onChange={sel('label')} aria-label={t('task.labels')}>
        <option value="">{t('filter.anyLabel')}</option>
        {labels.map((l) => (
          <option key={l} value={l}>
            {l}
          </option>
        ))}
      </select>
      <select value={q.get('due') ?? ''} onChange={sel('due')} aria-label={t('task.due')}>
        <option value="">{t('filter.anyDue')}</option>
        <option value="overdue">{t('filter.overdue')}</option>
        <option value="today">{t('filter.today')}</option>
        <option value="week">{t('filter.week')}</option>
        <option value="none">{t('filter.noDue')}</option>
      </select>
      {saved.length > 0 && (
        <select
          value=""
          aria-label={t('filter.saved')}
          onChange={(e) => {
            const f = data.savedFilters[(e.target as HTMLSelectElement).value];
            if (f) setQuery(queryToParams(f.query), true);
          }}
        >
          <option value="">{t('filter.saved')}…</option>
          {saved.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
      )}
      {active && (
        <>
          <button
            class="btn btn--sm btn--ghost"
            onClick={() => {
              const name = prompt(t('filter.saveName'));
              if (name?.trim())
                store.dispatch({
                  type: 'filter.upsert',
                  entity: ulid(),
                  payload: { name: name.trim().slice(0, 100), query: queryFromParams(q) },
                });
            }}
          >
            {t('filter.save')}
          </button>
          <button
            class="btn btn--sm btn--ghost"
            onClick={() =>
              setQuery(
                {
                  assignee: null,
                  label: null,
                  priority: null,
                  due: null,
                  status: null,
                  cat: null,
                  q: null,
                  sprint: null,
                },
                true,
              )
            }
          >
            {t('filter.clear')}
          </button>
        </>
      )}
    </div>
  );
}
