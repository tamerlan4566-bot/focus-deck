import { Localized } from '../state/language';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  BarChart3,
  Cloud,
  Coffee,
  CornerDownLeft,
  Download,
  FileJson,
  Globe,
  History,
  Home,
  LayoutDashboard,
  Link2,
  Lock,
  LockOpen,
  MonitorUp,
  Moon,
  Pause,
  Play,
  Plus,
  Radar,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  Sparkles,
  Sun,
  Timer,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { deckStore, useDeck } from '../state/store';
import { useUi } from '../state/ui';
import { isAlive } from '../types';
import { SOUND_META } from '../lib/meta';
import { cn } from './ui';

interface CommandItem {
  id: string;
  group: string;
  label: string;
  hint?: string;
  keywords?: string;
  icon: ReactNode;
  run: () => void;
}

export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const snap = useDeck();
  const ui = useUi();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setSelected(0);
    // Focus synchronously after mount so fast typists never lose the first characters.
    inputRef.current?.focus();
    const timer = setTimeout(() => inputRef.current?.focus(), 60);
    return () => clearTimeout(timer);
  }, [open]);

  const commands = useMemo<CommandItem[]>(() => {
    const doc = snap.doc;
    const quiet = doc.settings.quiet;
    const running = snap.timer.running;
    const go = (fn: () => void) => () => {
      onClose();
      fn();
    };
    const items: CommandItem[] = [
      // navigation
      { id: 'nav-overview', group: 'Перейти', label: 'Обзор', hint: 'Таймер и ритм дня', icon: <LayoutDashboard size={16} />, run: go(() => ui.navigate('overview')) },
      { id: 'nav-links', group: 'Перейти', label: 'Ссылки', hint: 'Трекер прогресса', icon: <Link2 size={16} />, run: go(() => ui.navigate('links')) },
      { id: 'nav-finds', group: 'Перейти', label: 'Находки', hint: 'Архив и связи', icon: <Sparkles size={16} />, run: go(() => ui.navigate('finds')) },
      { id: 'nav-radar', group: 'Перейти', label: 'Радар', hint: 'Изменения страниц', icon: <Radar size={16} />, run: go(() => ui.navigate('radar')) },
      { id: 'nav-analytics', group: 'Перейти', label: 'Аналитика', hint: 'Внимание по темам', icon: <BarChart3 size={16} />, run: go(() => ui.navigate('analytics')) },
      { id: 'nav-settings', group: 'Перейти', label: 'Настройки', hint: 'Данные и синхронизация', icon: <Settings size={16} />, run: go(() => ui.navigate('settings')) },

      // timer
      {
        id: 'timer-toggle',
        group: 'Таймер',
        label: running ? 'Пауза таймера' : 'Запустить таймер',
        hint: snap.timer.mode === 'focus' ? 'Фокус' : snap.timer.mode === 'break' ? 'Перерыв' : 'Отдых',
        keywords: 'старт стоп pause start',
        icon: running ? <Pause size={16} /> : <Play size={16} />,
        run: go(() => deckStore.toggleTimer()),
      },
      { id: 'timer-reset', group: 'Таймер', label: 'Сбросить таймер', keywords: 'reset', icon: <RotateCcw size={16} />, run: go(() => deckStore.resetTimer()) },
      { id: 'timer-focus', group: 'Таймер', label: 'Режим: Фокус', keywords: 'focus', icon: <Timer size={16} />, run: go(() => deckStore.setTimerMode('focus')) },
      { id: 'timer-break', group: 'Таймер', label: 'Режим: Перерыв', keywords: 'break', icon: <Coffee size={16} />, run: go(() => deckStore.setTimerMode('break')) },
      { id: 'timer-long', group: 'Таймер', label: 'Режим: Отдых', keywords: 'long break', icon: <Coffee size={16} />, run: go(() => deckStore.setTimerMode('longBreak')) },

      // modes
      {
        id: 'quiet',
        group: 'Режим',
        label: quiet ? 'Выключить тихий режим' : 'Включить тихий режим',
        hint: quiet ? 'сейчас включён' : 'сейчас выключен',
        keywords: 'quiet звук уведомления',
        icon: quiet ? <Sun size={16} /> : <Moon size={16} />,
        run: go(() => deckStore.toggleQuiet()),
      },
      {
        id: 'edit-lock',
        group: 'Режим',
        label: snap.editLocked ? 'Открыть замок правки' : 'Закрыть замок правки',
        hint: snap.editLocked ? 'сейчас закрыт · изменения заблокированы' : 'сейчас открыт · карточки можно двигать и менять',
        keywords: 'lock замок блокировка защита редактирование',
        icon: snap.editLocked ? <LockOpen size={16} /> : <Lock size={16} />,
        run: go(() => deckStore.toggleEditLock()),
      },
      {
        id: 'sound-silence',
        group: 'Звук',
        label: `Тишина${doc.settings.sound === 'silence' ? ' · выбрано' : ''}`,
        hint: SOUND_META.silence.hint,
        icon: <VolumeX size={16} />,
        run: go(() => deckStore.setSound('silence')),
      },
      {
        id: 'sound-rain',
        group: 'Звук',
        label: `Дождь${doc.settings.sound === 'rain' ? ' · выбрано' : ''}`,
        hint: SOUND_META.rain.hint,
        icon: <Volume2 size={16} />,
        run: go(() => deckStore.setSound('rain')),
      },
      {
        id: 'sound-pink',
        group: 'Звук',
        label: `Розовый шум${doc.settings.sound === 'pink' ? ' · выбрано' : ''}`,
        hint: SOUND_META.pink.hint,
        icon: <Volume2 size={16} />,
        run: go(() => deckStore.setSound('pink')),
      },
      ...(['fire', 'wind', 'ocean'] as const).map((sound) => ({
        id: `sound-${sound}`,
        group: 'Звук',
        label: `${SOUND_META[sound].label}${doc.settings.sound === sound ? ' · выбрано' : ''}`,
        hint: SOUND_META[sound].hint,
        icon: <Volume2 size={16} />,
        run: go(() => deckStore.setSound(sound)),
      })),

      // sync & data
      { id: 'sync-open', group: 'Синхронизация', label: 'Подключить устройство…', hint: 'Код, ссылка, QR', keywords: 'sync код ссылка qr', icon: <Cloud size={16} />, run: go(() => ui.openSync()) },
      {
        id: 'sync-now',
        group: 'Синхронизация',
        label: 'Синхронизировать сейчас',
        keywords: 'sync push pull обмен',
        icon: <RefreshCw size={16} />,
        run: go(() => void deckStore.syncNow()),
      },
      { id: 'export-backup', group: 'Данные', label: 'Экспортировать резервную копию', hint: 'JSON', keywords: 'backup export json', icon: <FileJson size={16} />, run: go(() => void deckStore.exportBackup()) },
      { id: 'export-csv', group: 'Данные', label: 'Экспортировать ссылки в CSV', keywords: 'csv таблица', icon: <Download size={16} />, run: go(() => void deckStore.exportCsv()) },
      { id: 'go-add-link', group: 'Данные', label: 'Перейти к добавлению ссылки', keywords: 'new link', icon: <Plus size={16} />, run: go(() => ui.navigate('links')) },

      // built-in browser
      {
        id: 'browser-open',
        group: 'Браузер',
        label: 'Открыть встроенный браузер',
        hint: snap.browser.open ? 'окно уже открыто' : 'адресная строка, навигация и история',
        keywords: 'browser браузер интернет web окно',
        icon: <Globe size={16} />,
        run: go(() => {
          deckStore.openBrowser();
          ui.navigate('overview');
        }),
      },
      {
        id: 'browser-home',
        group: 'Браузер',
        label: 'Браузер: стартовая страница с недавними',
        hint: `${snap.browserHistory.length} в истории`,
        keywords: 'browser home стартовая история недавние',
        icon: <Home size={16} />,
        run: go(() => {
          deckStore.openBrowser();
          deckStore.goBrowserHome();
        }),
      },
      ...(snap.appInfo.platform === 'web'
        ? [
            {
              id: 'download-app',
              group: 'Приложение',
              label: 'Скачать приложение для компьютера',
              hint: 'Windows и Linux · один клик с GitHub',
              keywords: 'download скачать установить windows linux appimage deb exe приложение',
              icon: <Download size={16} />,
              run: go(() => ui.openDownload()),
            },
          ]
        : []),
    ];

    // built-in browser history (only shown while searching)
    for (const entry of snap.browserHistory.slice(0, 12)) {
      items.push({
        id: `browser-history-${entry.url}`,
        group: 'История браузера',
        label: entry.title,
        hint: entry.host,
        keywords: `browser браузер история ${entry.url}`,
        icon: <History size={16} />,
        run: go(() => {
          deckStore.openBrowser(entry.url);
          ui.navigate('overview');
        }),
      });
    }

    // connected apps
    const apps = Object.values(doc.apps || {})
      .filter(isAlive)
      .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    for (const app of apps) {
      items.push({
        id: `app-${app.id}`,
        group: 'Приложения',
        label: `Открыть «${app.name}» в окне`,
        hint: app.url,
        keywords: `app приложение ${app.url}`,
        icon: <MonitorUp size={16} />,
        run: go(() => {
          deckStore.openEmbeddedApp(app.id);
          ui.navigate('overview');
        }),
      });
      items.push({
        id: `app-browser-${app.id}`,
        group: 'Приложения',
        label: `Открыть «${app.name}» во встроенном браузере`,
        hint: app.url,
        keywords: `app приложение браузер browser ${app.url}`,
        icon: <Globe size={16} />,
        run: go(() => {
          deckStore.openBrowser(app.url);
          ui.navigate('overview');
        }),
      });
    }
    if (snap.embeddedAppId) {
      items.push({
        id: 'app-close',
        group: 'Приложения',
        label: 'Закрыть встроенное окно',
        keywords: 'app close закрыть',
        icon: <X size={16} />,
        run: go(() => deckStore.closeEmbeddedApp()),
      });
    }

    // links: quick open in the browser
    const links = Object.values(doc.links)
      .filter(isAlive)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 60);
    for (const link of links) {
      items.push({
        id: `link-${link.id}`,
        group: 'Открыть ссылку',
        label: link.title,
        hint: link.domain,
        keywords: `${link.url} ${link.tags.join(' ')} ${link.topic}`,
        icon: <Link2 size={16} />,
        run: go(() => {
          deckStore.openLink(link.id);
          onClose();
        }),
      });
    }

    return items;
  }, [snap.doc, snap.timer.running, snap.timer.mode, snap.embeddedAppId, snap.editLocked, snap.browser.open, snap.browserHistory, snap.appInfo.platform, ui, onClose]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      // Keep the palette compact: no link or history lists until the user types something.
      return commands.filter((c) => c.group !== 'Открыть ссылку' && c.group !== 'История браузера').slice(0, 32);
    }
    const words = q.split(/\s+/).filter(Boolean);
    const scored: Array<{ item: CommandItem; score: number }> = [];
    for (const item of commands) {
      const hay = `${item.label} ${item.hint || ''} ${item.keywords || ''} ${item.group}`.toLowerCase();
      if (!words.every((w) => hay.includes(w))) continue;
      const label = item.label.toLowerCase();
      let score = 0;
      if (label.startsWith(q)) score += 30;
      else if (label.includes(q)) score += 18;
      if (item.group.toLowerCase().includes(q)) score += 6;
      if (item.group === 'Открыть ссылку') score -= 4;
      scored.push({ item, score });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, 40).map((s) => s.item);
  }, [commands, query]);

  useEffect(() => {
    setSelected((current) => Math.min(Math.max(0, current), Math.max(0, filtered.length - 1)));
  }, [filtered.length]);

  useEffect(() => {
    if (!open) return;
    const node = listRef.current?.querySelector<HTMLElement>(`[data-index="${selected}"]`);
    node?.scrollIntoView({ block: 'nearest' });
  }, [selected, open]);

  if (!open) return null;

  const runItem = (item: CommandItem | undefined) => {
    if (!item) return;
    onClose();
    // Let the overlay unmount before running heavy work like file exports.
    setTimeout(() => item.run(), 0);
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setSelected((i) => (filtered.length ? (i + 1) % filtered.length : 0));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setSelected((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      runItem(filtered[selected]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    }
  };

  let lastGroup = '';
  let flatIndex = -1;

  return createPortal(
    <div className="cmd-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="cmd-palette" role="dialog" aria-modal="true" aria-label="Палитра команд" onKeyDown={onKeyDown}>
        <div className="cmd-search">
          <Search size={17} />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelected(0);
            }}
            placeholder="Команда, раздел, приложение или ссылка…"
            aria-label="Поиск по командам"
            spellCheck={false}
            autoComplete="off"
          />
          <kbd>Esc</kbd>
        </div>
        <div className="cmd-list" ref={listRef} role="listbox">
          {filtered.length === 0 ? (
            <div className="cmd-empty">
              <Search size={20} />
              <span>Ничего не найдено по запросу «{query.trim()}»</span>
            </div>
          ) : (
            filtered.map((item) => {
              flatIndex += 1;
              const index = flatIndex;
              const showGroup = item.group !== lastGroup;
              lastGroup = item.group;
              return (
                <div key={item.id}>
                  {showGroup && <div className="cmd-group">{item.group}</div>}
                  <button
                    type="button"
                    role="option"
                    aria-selected={index === selected}
                    data-index={index}
                    className={cn('cmd-item', index === selected && 'is-active')}
                    onMouseMove={() => setSelected(index)}
                    onClick={() => runItem(item)}
                  >
                    <span className="cmd-item-icon">{item.icon}</span>
                    <span className="cmd-item-text">
                      <strong>{item.label}</strong>
                      {item.hint && <span>{item.hint}</span>}
                    </span>
                    {index === selected && <CornerDownLeft size={14} className="cmd-item-enter" />}
                  </button>
                </div>
              );
            })
          )}
        </div>
        <div className="cmd-foot">
          <span><kbd>↑</kbd><kbd>↓</kbd> <Localized text={"навигация"} /></span>
          <span><kbd>Enter</kbd> <Localized text={"выполнить"} /></span>
          <span><kbd>Ctrl</kbd>+<kbd>K</kbd> <Localized text={"открыть / закрыть"} /></span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
