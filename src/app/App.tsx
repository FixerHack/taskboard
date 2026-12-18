import { useEffect, useState } from 'preact/hooks';
import type { ComponentType } from 'preact';
import { useApp, useStore } from './context';
import { navigate, parseHash, setQuery, useRoute, type Route } from './router';
import { t } from '../i18n';
import { canCreateTasks, isLead, memberOf } from '../domain/permissions';
import { hasManyProjects, projectList } from './selectors';
import { Icon } from '../ui/Icon';
import { Avatar } from '../ui/Avatar';
import { CommandPalette } from '../ui/CommandPalette';
import { Toast } from '../ui/Toast';
import { ShortcutsHelp } from '../ui/ShortcutsHelp';
import { Onboarding } from '../features/onboarding/Onboarding';
import { Board } from '../features/board/Board';
import { ListView } from '../features/list/ListView';
import { MyTasks } from '../features/my-tasks/MyTasks';
import { TaskModal } from '../features/task-card/TaskModal';
import { NewTaskModal } from '../features/task-card/NewTaskModal';
import { Distribute } from '../features/lead/Distribute';
import { Inbox } from '../features/inbox/Inbox';
import { FilterBar } from '../features/list/FilterBar';
import { SyncIndicator } from '../features/settings/SyncIndicator';
import { PasswordForm } from '../features/settings/PasswordForm';
import { toggleTheme, currentTheme } from './theme';

/** Лінива загрузка важких маршрутів (окремі чанки). */
function lazyRoute<P extends object>(loader: () => Promise<{ default: ComponentType<P> }>): ComponentType<P> {
  let Comp: ComponentType<P> | null = null;
  let promise: Promise<void> | null = null;
  return function Lazy(props: P) {
    const [, force] = useState(0);
    if (Comp) return <Comp {...props} />;
    promise ??= loader().then((m) => {
      Comp = m.default;
    });
    void promise.then(() => force((x) => x + 1));
    return (
      <div class="loading" aria-busy="true">
        {t('common.loading')}
      </div>
    );
  };
}

export const preloadAnalytics = () => import('../features/analytics/Analytics');
const Analytics = lazyRoute(preloadAnalytics);
const Settings = lazyRoute(() => import('../features/settings/Settings'));
const Calendar = lazyRoute(() => import('../features/calendar/Calendar'));
const Workload = lazyRoute(() => import('../features/workload/Workload'));
const Sprints = lazyRoute(() => import('../features/sprints/Sprints'));
const Rules = lazyRoute(() => import('../features/rules/Rules'));
const Timeline = lazyRoute(() => import('../features/timeline/Timeline'));

export function App() {
  const ready = useApp((s) => s.ready);
  const team = useApp((s) => s.data.team);
  const me = useApp((s) => s.me);
  const onboarding = useApp((s) => s.onboarding);
  const mustChange = useApp((s) => !!s.sync.mustChangePassword);
  if (!ready) return <div class="loading">{t('common.loading')}</div>;
  // Вхід із тимчасовим паролем: спершу людина задає свій
  if (mustChange)
    return (
      <div class="onboarding">
        <div class="onboarding__card">
          <h2>{t('sync.srv.setOwnPassword')}</h2>
          <p class="muted">{t('sync.srv.setOwnPasswordHint')}</p>
          <PasswordForm />
        </div>
        <Toast />
      </div>
    );
  if (!team || !me || !team.members[me]?.active || onboarding !== null)
    return (
      <>
        <Onboarding />
        <Toast />
      </>
    );
  return <Shell />;
}

function isTyping(e: KeyboardEvent): boolean {
  const el = e.target as HTMLElement | null;
  return (
    !!el &&
    (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)
  );
}

function Shell() {
  const store = useStore();
  const route = useRoute();
  const [palette, setPalette] = useState(false);
  const [help, setHelp] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const canCreate = useApp((s) => canCreateTasks(s.data, s.me!));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPalette((p) => !p);
        return;
      }
      if (document.querySelector('.modal-backdrop:not(.is-closing)')) return;
      if (isTyping(e)) return;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) store.redo();
        else store.undo();
        return;
      }
      if (mod || e.altKey) return;
      switch (e.key) {
        case 'c':
          if (!canCreateTasks(store.state.data, store.state.me!)) break;
          e.preventDefault();
          setQuery({ new: '1' });
          break;
        case '/':
          e.preventDefault();
          document.getElementById('global-search')?.focus();
          break;
        case '?':
          setHelp(true);
          break;
        case 'j':
        case 'k':
          e.preventDefault();
          moveFocus(e.key === 'j' ? 1 : -1);
          break;
        case 'e':
        case 'Enter': {
          const id = (document.activeElement as HTMLElement | null)?.dataset.task;
          if (id) {
            e.preventDefault();
            setQuery({ task: id });
          }
          break;
        }
        case 'a': {
          const id = (document.activeElement as HTMLElement | null)?.dataset.task;
          if (id && isLead(store.state.data, store.state.me!)) {
            e.preventDefault();
            setQuery({ task: id, focus: 'assignee' });
          }
          break;
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => setNavOpen(false), [route.path]);

  const taskId = route.query.get('task');
  return (
    <div class={`shell ${navOpen ? 'shell--nav-open' : ''}`}>
      <a class="skip-link" href="#main">
        {t('a11y.skip')}
      </a>
      <Sidebar route={route} />
      <div class="shell__main">
        <Header route={route} onPalette={() => setPalette(true)} onMenu={() => setNavOpen((o) => !o)} />
        <main id="main" class="content" tabIndex={-1}>
          <RouteView route={route} />
        </main>
      </div>
      {taskId && <TaskModal taskId={taskId} focus={route.query.get('focus')} />}
      {route.query.get('new') && canCreate && <NewTaskModal route={route} />}
      {palette && <CommandPalette onClose={() => setPalette(false)} />}
      {help && <ShortcutsHelp onClose={() => setHelp(false)} />}
      <Toast />
    </div>
  );
}

function moveFocus(dir: 1 | -1): void {
  const cards = [...document.querySelectorAll<HTMLElement>('[data-task]')];
  if (cards.length === 0) return;
  const i = cards.indexOf(document.activeElement as HTMLElement);
  const next = cards[i === -1 ? 0 : Math.max(0, Math.min(cards.length - 1, i + dir))];
  next?.focus();
  next?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function RouteView({ route }: { route: Route }) {
  const projects = useApp((s) => projectList(s.data));
  const [a, b, c] = route.parts;
  if (a === 'p' && b) {
    if (!projects.some((p) => p.id === b)) return <Empty text={t('project.notFound')} />;
    if (c === 'list') return <ListView projectId={b} route={route} />;
    return <Board projectId={b} route={route} />;
  }
  switch (a) {
    case undefined: {
      const first = projects.find((p) => !p.archived);
      return <Redirect to={first ? `/p/${first.id}/board` : '/my'} />;
    }
    case 'my':
      return <MyTasks />;
    case 'all':
      return <ListView projectId={null} route={route} />;
    case 'calendar':
      return <Calendar />;
    case 'distribute':
      return <Distribute />;
    case 'workload':
      return <Workload />;
    case 'analytics':
      return <Analytics personal={b === 'me'} route={route} />;
    case 'sprints':
      return <Sprints />;
    case 'rules':
      return <Rules />;
    case 'timeline':
      return <Timeline />;
    case 'inbox':
      return <Inbox />;
    case 'settings':
      return <Settings tab={b ?? 'team'} />;
  }
  return <Empty text={t('common.notFound')} />;
}

/** Перенаправлення з кореня; не спрацьовує, якщо маршрут уже змінився до запуску ефекту. */
function Redirect({ to }: { to: string }) {
  useEffect(() => {
    if (parseHash(location.hash).parts.length === 0) navigate(to, undefined, true);
  }, [to]);
  return null;
}

function Empty({ text }: { text: string }) {
  return <div class="empty">{text}</div>;
}

function NavLink({
  to,
  icon,
  label,
  active,
  badge,
}: {
  to: string;
  icon: string;
  label: string;
  active: boolean;
  badge?: number;
}) {
  return (
    <a
      href={'#' + to}
      class={`nav__link ${active ? 'is-active' : ''}`}
      aria-current={active ? 'page' : undefined}
    >
      <Icon name={icon} />
      <span>{label}</span>
      {badge ? <span class="badge">{badge}</span> : null}
    </a>
  );
}

/** Інструкція (статичні сторінки public/guide): тімліду — його, іншим — для працівника. */
export function guideUrl(lead: boolean): string {
  return `${import.meta.env.BASE_URL}guide/${lead ? 'lead' : 'worker'}.html`;
}

function Sidebar({ route }: { route: Route }) {
  const team = useApp((s) => s.data.team)!;
  const me = useApp((s) => s.me)!;
  const projects = useApp((s) => projectList(s.data));
  const unread = useApp((s) => (s.data.notifications[me] ?? []).filter((n) => !n.read).length);
  const lead = useApp((s) => isLead(s.data, me));
  const many = useApp((s) => hasManyProjects(s.data));
  const boardProject = projects.find((x) => !x.archived);
  const p = route.path;
  const [, , view] = route.parts;
  return (
    <nav class="sidebar" aria-label={t('nav.main')}>
      <div class="sidebar__brand">
        <img src={`${import.meta.env.BASE_URL}icon.svg`} width="24" height="24" alt="" />
        <strong>{team.name}</strong>
      </div>
      {!many && boardProject && (
        <NavLink
          to={`/p/${boardProject.id}/${view === 'list' ? 'list' : 'board'}`}
          icon="board"
          label={t('view.board')}
          active={route.parts[0] === 'p'}
        />
      )}
      <NavLink to="/my" icon="user" label={t('nav.myTasks')} active={p === '/my'} />
      <NavLink to="/inbox" icon="inbox" label={t('nav.inbox')} active={p === '/inbox'} badge={unread} />
      <NavLink to="/all" icon="list" label={t('nav.allTasks')} active={p === '/all'} />
      <NavLink to="/calendar" icon="calendar" label={t('nav.calendar')} active={p === '/calendar'} />
      <NavLink to="/timeline" icon="timeline" label={t('nav.timeline')} active={p === '/timeline'} />
      <div class="nav__section">{t('nav.team')}</div>
      {lead && (
        <NavLink to="/distribute" icon="users" label={t('nav.distribute')} active={p === '/distribute'} />
      )}
      <NavLink to="/workload" icon="clock" label={t('nav.workload')} active={p === '/workload'} />
      <NavLink to="/analytics" icon="chart" label={t('nav.analytics')} active={p === '/analytics'} />
      <NavLink to="/analytics/me" icon="chart" label={t('nav.myStats')} active={p === '/analytics/me'} />
      <NavLink to="/sprints" icon="sprint" label={t('nav.sprints')} active={p === '/sprints'} />
      <NavLink to="/rules" icon="zap" label={t('nav.rules')} active={p === '/rules'} />
      {many ? (
        <>
          <div class="nav__section">
            {t('nav.projects')}
            {lead && (
              <a
                class="icon-btn icon-btn--sm"
                href="#/settings/projects"
                title={t('project.new')}
                aria-label={t('project.new')}
              >
                <Icon name="plus" size={14} />
              </a>
            )}
          </div>
          {projects
            .filter((x) => !x.archived)
            .map((x) => (
              <a
                key={x.id}
                href={`#/p/${x.id}/${view === 'list' ? 'list' : 'board'}`}
                class={`nav__link ${route.parts[1] === x.id ? 'is-active' : ''}`}
                aria-current={route.parts[1] === x.id ? 'page' : undefined}
              >
                <span class="dot" style={{ background: x.color }} />
                <span>{x.name}</span>
              </a>
            ))}
        </>
      ) : null}
      <div class="sidebar__spacer" />
      <a class="nav__link" href={guideUrl(lead)} target="_blank" rel="noopener">
        <Icon name="help" />
        <span>{t('nav.guide')}</span>
      </a>
      <NavLink to="/settings" icon="settings" label={t('nav.settings')} active={p.startsWith('/settings')} />
    </nav>
  );
}

function Header({ route, onPalette, onMenu }: { route: Route; onPalette: () => void; onMenu: () => void }) {
  const store = useStore();
  const me = useApp((s) => s.me)!;
  const member = useApp((s) => memberOf(s.data, me));
  const canUndo = useApp((s) => s.canUndo);
  const canRedo = useApp((s) => s.canRedo);
  const canCreate = useApp((s) => canCreateTasks(s.data, me));
  const [theme, setTheme] = useState(currentTheme());
  const q = route.query.get('q') ?? '';
  const project = route.parts[0] === 'p' ? route.parts[1] : null;
  const view = route.parts[2] ?? 'board';
  const showFilters = !!project || route.parts[0] === 'all';
  return (
    <header class="header">
      <button class="icon-btn header__menu" onClick={onMenu} aria-label={t('nav.menu')}>
        <Icon name="menu" />
      </button>
      {project && (
        <div class="seg" role="tablist" aria-label={t('view.switch')}>
          <a
            role="tab"
            aria-selected={view === 'board'}
            class={view === 'board' ? 'is-active' : ''}
            href={`#/p/${project}/board${location.hash.includes('?') ? '?' + route.query : ''}`}
          >
            <Icon name="board" /> {t('view.board')}
          </a>
          <a
            role="tab"
            aria-selected={view === 'list'}
            class={view === 'list' ? 'is-active' : ''}
            href={`#/p/${project}/list${location.hash.includes('?') ? '?' + route.query : ''}`}
          >
            <Icon name="list" /> {t('view.list')}
          </a>
        </div>
      )}
      <label class="search">
        <Icon name="search" />
        <span class="sr-only">{t('search.label')}</span>
        <input
          id="global-search"
          type="search"
          placeholder={t('search.placeholder')}
          value={q}
          onInput={(e) => setQuery({ q: (e.target as HTMLInputElement).value || null }, true)}
          onKeyDown={(e) => e.key === 'Escape' && (e.target as HTMLInputElement).blur()}
        />
      </label>
      {showFilters && <FilterBar route={route} />}
      <div class="header__spacer" />
      <SyncIndicator />
      <button
        class="icon-btn hide-sm"
        onClick={() => store.undo()}
        disabled={!canUndo}
        title={t('action.undo') + ' (⌘Z)'}
        aria-label={t('action.undo')}
      >
        <Icon name="undo" />
      </button>
      <button
        class="icon-btn hide-sm"
        onClick={() => store.redo()}
        disabled={!canRedo}
        title={t('action.redo') + ' (⇧⌘Z)'}
        aria-label={t('action.redo')}
      >
        <Icon name="redo" />
      </button>
      <button class="btn btn--ghost hide-sm" onClick={onPalette} title="⌘K">
        ⌘K
      </button>
      <button
        class="icon-btn"
        onClick={() => setTheme(toggleTheme())}
        aria-label={t('theme.toggle')}
        title={t('theme.toggle')}
      >
        <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
      </button>
      {canCreate && (
        <button class="btn btn--primary" onClick={() => setQuery({ new: '1' })} title="C">
          <Icon name="plus" /> <span class="hide-sm">{t('task.new')}</span>
        </button>
      )}
      <a href="#/settings/profile" class="header__me" title={member?.name}>
        <Avatar member={member} size={28} />
      </a>
    </header>
  );
}
