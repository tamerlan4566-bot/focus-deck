import { useAppearance } from './state/appearance';
import { WebMiniTimer } from './components/WebMiniTimer';
import { Focus } from 'lucide-react';
import { FocusScreen, FullscreenButton, useFocusScreen } from './components/FocusScreen';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  CheckCircle2,
  Cloud,
  CloudOff,
  Download,
  Globe,
  LayoutDashboard,
  Link2,
  Lock,
  LockOpen,
  Moon,
  Radar,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  Sun,
  TriangleAlert,
  WifiOff,
  X,
} from 'lucide-react';
import { deckStore, useDeck } from './state/store';
import { ROUTE_META, UiContext, useUi, type Route } from './state/ui';
import { OverviewPage } from './pages/OverviewPage';
import { useLanguage } from './state/language';
const LinksPage = lazy(() => import('./pages/LinksPage').then(m => ({ default: m.LinksPage })));
const FindsPage = lazy(() => import('./pages/FindsPage').then(m => ({ default: m.FindsPage })));
const RadarPage = lazy(() => import('./pages/RadarPage').then(m => ({ default: m.RadarPage })));
const AnalyticsPage = lazy(() => import('./pages/AnalyticsPage').then(m => ({ default: m.AnalyticsPage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage').then(m => ({ default: m.SettingsPage })));
import { SyncModal } from './components/SyncModal';
import { CommandPalette } from './components/CommandPalette';
import { BrowserWindow } from './components/BrowserWindow';
import { DownloadModal } from './components/DownloadModal';
import { LogoMark, cn } from './components/ui';
import { formatClock } from './lib/time';

const ROUTES: Route[] = ['overview', 'links', 'finds', 'radar', 'analytics', 'settings'];

const NAV_ITEMS: Array<{ id: Route; label: string; icon: typeof LayoutDashboard; hint: string }> = [
  { id: 'overview', label: 'Обзор', icon: LayoutDashboard, hint: 'Таймер и ритм дня' },
  { id: 'links', label: 'Ссылки', icon: Link2, hint: 'Трекер прогресса' },
  { id: 'finds', label: 'Находки', icon: Sparkles, hint: 'Архив и связи' },
  { id: 'radar', label: 'Радар', icon: Radar, hint: 'Изменения страниц' },
  { id: 'analytics', label: 'Аналитика', icon: BarChart3, hint: 'Внимание по темам' },
  { id: 'settings', label: 'Настройки', icon: Settings, hint: 'Данные и синхронизация' },
];

function parseHash(): { route: Route; pair: string | null } {
  const raw = window.location.hash.replace(/^#\/?/, '');
  const [pathPart, queryPart] = raw.split('?');
  const route = ROUTES.includes(pathPart as Route) ? (pathPart as Route) : 'overview';
  let pair: string | null = null;
  const search = new URLSearchParams(queryPart || '');
  if (search.get('pair')) pair = search.get('pair');
  return { route, pair };
}

function Splash() {
  return (
    <div className="splash">
      <div className="splash-glow" aria-hidden="true" />
      <LogoMark size={64} />
      <h1>Focus Deck</h1>
      <p>Собираем ваш рабочий стол внимания…</p>
      <div className="splash-bar"><span /></div>
    </div>
  );
}

function FatalScreen({ message }: { message: string }) {
  return (
    <div className="splash splash-fatal">
      <div className="splash-icon"><TriangleAlert size={28} /></div>
      <h1>Не удалось запустить Focus Deck</h1>
      <p>{message}</p>
      <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
        <RefreshCw size={16} /> Перезагрузить
      </button>
    </div>
  );
}

function SyncPill({ onClick }: { onClick: () => void }) {
  const snap = useDeck();
  const { sync } = snap;
  const label =
    sync.status === 'synced'
      ? 'Синхронизировано'
      : sync.status === 'syncing'
        ? 'Синхронизация…'
        : sync.status === 'connecting'
          ? 'Подключение…'
          : sync.status === 'offline'
            ? 'Офлайн'
            : 'Ошибка синхронизации';
  const Icon = sync.status === 'synced' ? Cloud : sync.status === 'offline' || sync.status === 'error' ? CloudOff : RefreshCw;
  return (
    <button type="button" className={cn('sync-pill', `sync-${sync.status}`)} onClick={onClick} title={sync.error || 'Открыть подключение устройств'}>
      <Icon size={15} className={cn((sync.status === 'syncing' || sync.status === 'connecting') && 'spin')} />
      <span className="sync-pill-label">{label}</span>
      <span className="sync-pill-dot" />
    </button>
  );
}

function Topbar({
  onOpenSync,
  onOpenPalette,
  onToggleSidebar,
  onFocus,
  onFullscreen,
  fullscreen,
}: {
  onOpenSync: () => void;
  onOpenPalette: () => void;
  onToggleSidebar?: () => void;
  onFocus: () => void;
  onFullscreen: () => void;
  fullscreen: boolean;
}) {
  const { language, setLanguage, t } = useLanguage();
  const snap = useDeck();
  const ui = useUi();
  const quiet = snap.doc.settings.quiet;
  const locked = snap.editLocked;
  const browserOpen = snap.browser.open;
  const local = formatClock(snap.now);
  const utc = formatClock(snap.now, 'UTC');
  return (
    <header className="topbar">
      <div className="topbar-inner">
      <div className="topbar-left">
        {onToggleSidebar && (
          <button type="button" className="icon-btn topbar-menu" onClick={onToggleSidebar} aria-label="Открыть меню">
            <LayoutDashboard size={18} />
          </button>
        )}
        <div className="topbar-date">
          <span className="topbar-weekday">{new Intl.DateTimeFormat(language === 'en' ? 'en-US' : 'ru-RU', { weekday: 'short' }).format(new Date(snap.now))}</span>
          <span className="topbar-day">{new Intl.DateTimeFormat(language === 'en' ? 'en-US' : 'ru-RU', { day: 'numeric', month: 'long' }).format(new Date(snap.now))}</span>
        </div>
      </div>
      <div className="topbar-clock" aria-label={`${local} местное время, ${utc} UTC`}>
        <span className="topbar-local">
          {local.slice(0, 5)}
          <small>{local.slice(5)}</small>
        </span>
        <span className="topbar-utc">
          <span className="utc-dot" /> UTC {utc}
        </span>
      </div>
      <div className="topbar-right">
        <FullscreenButton active={fullscreen} onClick={onFullscreen} />
        <button type="button" className="icon-btn" title={t("Режим фокуса")} aria-label={t("Режим фокуса")} onClick={onFocus}><Focus size={17} /></button>
        <button type="button" className="topbar-cmd" onClick={() => setLanguage(language === 'ru' ? 'en' : 'ru')} title={language === 'ru' ? 'Switch to English' : 'Переключить на русский'} aria-label={language === 'ru' ? 'Switch to English' : 'Переключить на русский'}>{language === 'ru' ? 'RU' : 'EN'}</button>
        <button
          type="button"
          className="topbar-cmd"
          onClick={onOpenPalette}
          title="Палитра команд и быстрый переход (Ctrl+K)"
          aria-label="Открыть палитру команд"
        >
          <Search size={15} />
          <span className="topbar-cmd-label">{t('Команды')}</span>
          <kbd>Ctrl K</kbd>
        </button>
        {snap.appInfo.platform === 'web' && (
          <button
            type="button"
            className="topbar-download"
            onClick={ui.openDownload}
            title="Скачать приложение для Windows или Linux в один клик"
            aria-label="Скачать приложение"
          >
            <Download size={15} />
            <span className="topbar-download-label">{t('Скачать')}</span>
          </button>
        )}
        <button
          type="button"
          className={cn('topbar-browser', browserOpen && 'is-on')}
          onClick={() => (browserOpen ? deckStore.closeBrowser() : deckStore.openBrowser())}
          aria-pressed={browserOpen}
          title={browserOpen ? 'Закрыть встроенный браузер' : 'Открыть встроенный браузер: адресная строка, навигация и история'}
          aria-label={browserOpen ? 'Закрыть встроенный браузер' : 'Открыть встроенный браузер'}
        >
          <Globe size={15} />
          <span className="topbar-browser-label">{t('Браузер')}</span>
        </button>
        <button
          type="button"
          className={cn('edit-lock', locked ? 'is-locked' : 'is-open')}
          onClick={() => deckStore.toggleEditLock()}
          aria-pressed={locked}
          data-edit-lock={locked ? 'locked' : 'open'}
          title={
            locked
              ? 'Замок правки закрыт: карточки и данные защищены от случайных изменений. Нажмите, чтобы разблокировать'
              : 'Замок правки открыт: нажмите, чтобы защитить карточки и данные от случайных перемещений, изменения размера и правок'
          }
          aria-label={locked ? 'Замок правки закрыт — разблокировать редактирование' : 'Замок правки открыт — заблокировать редактирование'}
        >
          {locked ? <Lock size={15} /> : <LockOpen size={15} />}
          <span className="edit-lock-label">Замок правки</span>
          <span className="edit-lock-state">{locked ? 'закрыт' : 'открыт'}</span>
        </button>
        <SyncPill onClick={onOpenSync} />
        <button
          type="button"
          className={cn('quiet-toggle', quiet && 'is-on')}
          onClick={() => deckStore.toggleQuiet()}
          aria-pressed={quiet}
          title={quiet ? 'Выключить тихий режим' : 'Включить тихий режим: без звука, уведомлений и счётчиков'}
        >
          {quiet ? <Moon size={15} /> : <Sun size={15} />}
          <span className="quiet-label">{quiet ? 'Тихий режим' : 'Тихий режим'}</span>
          <span className="quiet-state">{quiet ? 'вкл' : 'выкл'}</span>
        </button>
      </div>
      </div>
    </header>
  );
}

function Sidebar({
  route,
  onNavigate,
  onOpenSync,
  onClose,
}: {
  route: Route;
  onNavigate: (route: Route) => void;
  onOpenSync: () => void;
  onClose?: () => void;
}) {
  const { t } = useLanguage();
  const snap = useDeck();
  const { sync, doc } = snap;
  const quiet = doc.settings.quiet;
  const statusTone = sync.status === 'synced' ? 'ok' : sync.status === 'offline' || sync.status === 'error' ? 'warn' : 'wait';
  const statusText =
    sync.status === 'synced'
      ? 'Синхронизировано'
      : sync.status === 'syncing'
        ? 'Обмен изменениями…'
        : sync.status === 'connecting'
          ? 'Подключение…'
          : sync.status === 'offline'
            ? 'Офлайн-режим'
            : 'Ошибка синхронизации';
  const counts: Partial<Record<Route, number>> = {
    links: Object.values(doc.links).filter((l) => !l._x).length,
    finds: Object.values(doc.finds).filter((f) => !f._x).length,
  };

  return (
    <aside className="sidebar">
      <div className="brand">
        <LogoMark size={42} />
        <div className="brand-text">
          <span className="brand-name">Focus Deck</span>
          <span className="brand-sub">{t('стол внимания')}</span>
        </div>
        {onClose && (
          <button type="button" className="icon-btn sidebar-close" onClick={onClose} aria-label="Закрыть меню">
            <X size={18} />
          </button>
        )}
      </div>

      <div className="sidebar-section-label">{t('Пространство')}</div>
      <nav className="nav" aria-label={t('Основная навигация')}>
        {NAV_ITEMS.map(({ id, label, icon: Icon, hint }) => (
          <button
            key={id}
            type="button"
            className={cn('nav-item', route === id && 'is-active')}
            onClick={() => onNavigate(id)}
            aria-current={route === id ? 'page' : undefined}
            title={t(hint)}
          >
            <Icon size={18} />
            <span className="nav-label">{t(label)}</span>
            {counts[id] !== undefined && <span className="nav-count">{counts[id]}</span>}
            {route === id && <span className="nav-indicator" />}
          </button>
        ))}
      </nav>

      <div className="sidebar-spacer" />

      <div className={cn('sidebar-sync', `tone-${statusTone}`)}>
        <div className="sidebar-sync-head">
          <span className="sync-dot" />
          <strong>{statusText}</strong>
        </div>
        <p className="sidebar-sync-code" title={snap.workspaceCode}>{snap.workspaceCode}</p>
        <p className="sidebar-sync-text">
          {quiet
            ? 'Тихий режим: звук и числа приглушены.'
            : sync.lastSyncAt
              ? `Последний обмен ${formatClock(sync.lastSyncAt).slice(0, 5)} · ${snap.appInfo.platform === 'desktop' ? 'SQLite' : snap.appInfo.storageKind}`
              : 'Локальные данные уже сохранены на устройстве.'}
        </p>
        <button type="button" className="btn btn-ghost btn-sm sidebar-sync-btn" onClick={onOpenSync}>
          {sync.status === 'offline' || sync.status === 'error' ? <WifiOff size={14} /> : <RefreshCw size={14} />}
          Подключить устройство
        </button>
      </div>

      <div className="sidebar-foot">
        <span>Focus Deck · v{snap.appInfo.version}</span>
        <span>{snap.appInfo.platform === 'desktop' ? 'desktop' : 'web'}</span>
      </div>
    </aside>
  );
}

function MobileNav({ route, onNavigate }: { route: Route; onNavigate: (route: Route) => void }) {
  const { t } = useLanguage();
  const items = NAV_ITEMS.filter((i) => i.id !== 'settings');
  return (
    <nav className="mobile-nav" aria-label={t('Мобильная навигация')}>
      {items.map(({ id, label, icon: Icon }) => (
        <button
          key={id}
          type="button"
          className={cn('mobile-nav-item', route === id && 'is-active')}
          onClick={() => onNavigate(id)}
          aria-current={route === id ? 'page' : undefined}
        >
          <Icon size={19} />
          <span>{t(label)}</span>
        </button>
      ))}
    </nav>
  );
}

function Toasts() {
  const snap = useDeck();
  return (
    <div className="toasts" role="status" aria-live="polite">
      {snap.toasts.map((t) => (
        <div key={t.id} className={cn('toast', `toast-${t.tone}`)}>
          {t.tone === 'success' ? <CheckCircle2 size={16} /> : t.tone === 'warn' ? <TriangleAlert size={16} /> : <Sparkles size={16} />}
          <span>{t.message}</span>
          <button type="button" className="toast-close" onClick={() => deckStore.dismissToast(t.id)} aria-label="Закрыть уведомление">
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}

function PairBanner() {
  const snap = useDeck();
  if (!snap.pairSuggestion) return null;
  const code = snap.pairSuggestion;
  return (
    <div className="pair-banner">
      <div className="pair-banner-text">
        <Sparkles size={16} />
        <span>
          По ссылке передано пространство <code>{code}</code>. Подключиться к нему на этом устройстве?
        </span>
      </div>
      <div className="pair-banner-actions">
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={() => {
            deckStore.dismissPairSuggestion();
            void deckStore.joinWorkspace(code);
          }}
        >
          Подключиться
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => deckStore.dismissPairSuggestion()}>
          Оставить текущее
        </button>
      </div>
    </div>
  );
}

export default function App() {
  const focusScreen = useFocusScreen();
  const appearance = useAppearance();
  const autoFocus = useRef(false);
  const [webMini, setWebMini] = useState(false);
  const { language, t } = useLanguage();
  const snap = useDeck();
  const [route, setRoute] = useState<Route>(() => parseHash().route);
  const [syncOpen, setSyncOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [downloadOpen, setDownloadOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const mainRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const running = snap.timer.running && snap.timer.mode === 'focus';
    if (appearance.smartFocus && running && !autoFocus.current && !focusScreen.focus) {
      autoFocus.current = true;
      focusScreen.openFocus();
    } else if ((!running || !appearance.smartFocus) && autoFocus.current) {
      autoFocus.current = false;
      focusScreen.closeFocus();
    }
  }, [snap.timer.running, snap.timer.mode, appearance.smartFocus, focusScreen.openFocus, focusScreen.closeFocus]);
  const toggleMini = () => {
    if (window.focusDeck?.toggleMiniTimer) void window.focusDeck.toggleMiniTimer().catch(() => undefined);
    else setWebMini(v => !v);
  };

  useEffect(() => {
    void deckStore.init();
    const onHash = () => {
      setRoute(parseHash().route);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // Ctrl+K / Cmd+K opens the command palette from anywhere.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Desktop shell: tray menu and the global Ctrl+Shift+Space hotkey send timer commands.
  useEffect(() => {
    const bridge = window.focusDeck;
    if (!bridge) return;
    return bridge.onCommand((command) => deckStore.handleDesktopCommand(command));
  }, []);

  // Keep the tray tooltip / menu in sync with the local timer state.
  const timerMode = snap.timer.mode;
  const timerRunning = snap.timer.running;
  const timerRemaining = snap.timer.remainingSec;
  useEffect(() => {
    const bridge = window.focusDeck;
    if (!bridge || !snap.ready) return;
    const timer = setTimeout(() => {
      void bridge.updateTray({ mode: timerMode, running: timerRunning, remainingSec: timerRemaining }).catch(() => undefined);
    }, 150);
    return () => clearTimeout(timer);
  }, [timerMode, timerRunning, timerRemaining, snap.ready]);

  const navigate = useCallback((next: Route) => {
    setRoute(next);
    setDrawerOpen(false);
    try {
      const hash = next === 'overview' ? '' : `#/${next}`;
      if (window.location.hash !== hash) {
        window.history.pushState(null, '', `${window.location.pathname}${window.location.search}${hash}`);
      }
    } catch {
      // ignore
    }
    mainRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const openSync = useCallback(() => setSyncOpen(true), []);
  const openDownload = useCallback(() => setDownloadOpen(true), []);

  const ctx = useMemo(
    () => ({ openSync, openDownload, navigate, route }),
    [openSync, openDownload, navigate, route],
  );

  if (snap.fatalError) return <FatalScreen message={snap.fatalError} />;
  if (!snap.ready) return <Splash />;

  const meta = ROUTE_META[route];
  const quiet = snap.doc.settings.quiet;

  return (
    <UiContext.Provider value={ctx}>
      <div className={cn('app', `platform-${snap.appInfo.platform}`, `os-${snap.appInfo.osKind}`, quiet && 'is-quiet', `route-${route}`)}>
        <div className="app-bg" aria-hidden="true">
          <span className="bg-orb bg-orb-emerald" />
          <span className="bg-orb bg-orb-amber" />
          <span className="bg-grid" />
        </div>

        <div className="app-sidebar-desktop">
          <Sidebar route={route} onNavigate={navigate} onOpenSync={openSync} />
        </div>

        {drawerOpen && (
          <div className="drawer-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setDrawerOpen(false); }}>
            <div className="drawer-panel">
              <Sidebar route={route} onNavigate={navigate} onOpenSync={() => { setDrawerOpen(false); openSync(); }} onClose={() => setDrawerOpen(false)} />
            </div>
          </div>
        )}

        <div className="app-main">
          <Topbar onOpenSync={openSync} onOpenPalette={() => setPaletteOpen(true)} onToggleSidebar={() => setDrawerOpen(true)} onFocus={focusScreen.openFocus} onFullscreen={focusScreen.toggleFullscreen} fullscreen={focusScreen.fullscreen} />
          <PairBanner />
          <main className="app-content" ref={mainRef}>
            <div className="page-heading">
              <div className="eyebrow">{language === 'en' ? `FOCUS DECK / ${route.toUpperCase()}` : meta.eyebrow}</div>
              <div className="page-heading-row">
                <h1>{t(meta.title)}</h1>
                <p>{t(meta.subtitle)}</p>
              </div>
            </div>
            {route === 'overview' && <OverviewPage onMini={toggleMini} />}
            <Suspense fallback={<div className="muted-text" role="status">{language === 'en' ? 'Loading…' : 'Загрузка…'}</div>}>
            {route === 'links' && <LinksPage />}
            {route === 'finds' && <FindsPage />}
            {route === 'radar' && <RadarPage />}
            {route === 'analytics' && <AnalyticsPage />}
            {route === 'settings' && <SettingsPage />}
            </Suspense>
          </main>
        </div>

        <MobileNav route={route} onNavigate={navigate} />
        <BrowserWindow />
        <SyncModal open={syncOpen} onClose={() => setSyncOpen(false)} onOpenSettings={() => navigate('settings')} />
        <DownloadModal open={downloadOpen} onClose={() => setDownloadOpen(false)} />
        <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
        <Toasts />
        {webMini && <WebMiniTimer onClose={() => setWebMini(false)} />}
        {focusScreen.focus && <FocusScreen onClose={focusScreen.closeFocus} />}
      </div>
    </UiContext.Provider>
  );
}
