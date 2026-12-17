// Cmd/Ctrl+K — палітра команд: навігація, дії, пошук задач.
import { useMemo, useState } from 'preact/hooks';
import { useApp, useStore } from '../app/context';
import { navigate, setQuery } from '../app/router';
import { liveTasks, projectList } from '../app/selectors';
import { toggleTheme } from '../app/theme';
import { canCreateTasks, isLead } from '../domain/permissions';
import { t } from '../i18n';
import { Modal } from './Modal';

interface Cmd {
  id: string;
  label: string;
  hint?: string;
  run: () => void;
}

export function CommandPalette({ onClose }: { onClose: () => void }) {
  const store = useStore();
  const data = useApp((s) => s.data);
  const me = useApp((s) => s.me)!;
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);

  const commands = useMemo<Cmd[]>(() => {
    const go = (path: string) => () => navigate(path);
    const list: Cmd[] = [
      { id: 'my', label: t('nav.myTasks'), run: go('/my') },
      { id: 'inbox', label: t('nav.inbox'), run: go('/inbox') },
      { id: 'all', label: t('nav.allTasks'), run: go('/all') },
      { id: 'cal', label: t('nav.calendar'), run: go('/calendar') },
      { id: 'timeline', label: t('nav.timeline'), run: go('/timeline') },
      { id: 'workload', label: t('nav.workload'), run: go('/workload') },
      { id: 'analytics', label: t('nav.analytics'), run: go('/analytics') },
      { id: 'mystats', label: t('nav.myStats'), run: go('/analytics/me') },
      { id: 'sprints', label: t('nav.sprints'), run: go('/sprints') },
      { id: 'rules', label: t('nav.rules'), run: go('/rules') },
      { id: 'settings', label: t('nav.settings'), run: go('/settings') },
      { id: 'sync', label: t('settings.sync'), run: go('/settings/sync') },
      { id: 'theme', label: t('theme.toggle'), run: () => toggleTheme() },
      { id: 'undo', label: t('action.undo'), hint: '⌘Z', run: () => store.undo() },
      { id: 'redo', label: t('action.redo'), hint: '⇧⌘Z', run: () => store.redo() },
    ];
    if (canCreateTasks(data, me))
      list.unshift({ id: 'new', label: t('task.new'), hint: 'C', run: () => setQuery({ new: '1' }) });
    if (isLead(data, me))
      list.splice(1, 0, { id: 'dist', label: t('nav.distribute'), run: go('/distribute') });
    for (const p of projectList(data)) {
      if (p.archived) continue;
      list.push({ id: 'pb' + p.id, label: `${p.name} — ${t('view.board')}`, run: go(`/p/${p.id}/board`) });
      list.push({ id: 'pl' + p.id, label: `${p.name} — ${t('view.list')}`, run: go(`/p/${p.id}/list`) });
    }
    return list;
  }, [data, me]);

  const results = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const cmds = needle ? commands.filter((c) => c.label.toLowerCase().includes(needle)) : commands;
    const tasks: Cmd[] = needle
      ? liveTasks(data)
          .filter((x) => x.title.toLowerCase().includes(needle))
          .slice(0, 20)
          .map((x) => ({
            id: 't' + x.id,
            label: x.title,
            hint: data.projects[x.projectId]?.name ?? '',
            run: () => setQuery({ task: x.id }),
          }))
      : [];
    return [...cmds, ...tasks].slice(0, 50);
  }, [q, commands, data]);

  const run = (c: Cmd | undefined) => {
    if (!c) return;
    onClose();
    c.run();
  };

  return (
    <Modal onClose={onClose} label={t('palette.title')}>
      <div class="palette">
        <input
          class="palette__input"
          autofocus
          placeholder={t('palette.placeholder')}
          value={q}
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={results[sel] ? `pc-${results[sel]!.id}` : undefined}
          onInput={(e) => {
            setQ((e.target as HTMLInputElement).value);
            setSel(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setSel((s) => Math.min(results.length - 1, s + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setSel((s) => Math.max(0, s - 1));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              run(results[sel]);
            }
          }}
        />
        <ul class="palette__list" id="palette-list" role="listbox">
          {results.map((c, i) => (
            <li
              key={c.id}
              id={`pc-${c.id}`}
              role="option"
              aria-selected={i === sel}
              class={i === sel ? 'is-active' : ''}
              onMouseEnter={() => setSel(i)}
              onClick={() => run(c)}
            >
              <span>{c.label}</span>
              {c.hint && <span class="muted">{c.hint}</span>}
            </li>
          ))}
          {results.length === 0 && <li class="muted">{t('common.nothingFound')}</li>}
        </ul>
      </div>
    </Modal>
  );
}
