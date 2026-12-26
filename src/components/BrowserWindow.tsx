import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  ArrowRight,
  Clock,
  ExternalLink,
  Globe,
  History,
  Home,
  Lock,
  Maximize2,
  Minimize2,
  RefreshCw,
  Search,
  ShieldAlert,
  TriangleAlert,
  X,
} from 'lucide-react';
import { deckStore, useDeck } from '../state/store';
import { domainOf } from '../lib/domain';
import { isBrowserUrl, prepareBrowserUrl } from '../lib/browser';
import { isDesktop, openExternal } from '../lib/storage';
import { timeAgo } from '../lib/time';
import type { BrowserHistoryEntry } from '../types';
import { Monogram, cn } from './ui';

interface WebviewElement extends HTMLElement {
  src: string;
  reload(): void;
  stop(): void;
  goBack(): void;
  goForward(): void;
  canGoBack(): boolean;
  canGoForward(): boolean;
  getURL(): string;
  getTitle(): string;
  loadURL(url: string): Promise<void>;
}

interface FailDetail {
  errorCode?: number;
  errorDescription?: string;
  validatedURL?: string;
  isMainFrame?: boolean;
}

interface TitleDetail {
  title?: string;
}

const ERR_ABORTED = -3;
/** Web iframe: a page that has not fired `load` by then is treated as slow or refusing embedding. */
const WEB_FRAME_TIMEOUT_MS = 12000;

const SUGGESTIONS = ['example.com', 'developer.mozilla.org', 'wikipedia.org'];

function HistoryRows({
  entries,
  now,
  onOpen,
  onRemove,
  emptyText,
}: {
  entries: BrowserHistoryEntry[];
  now: number;
  onOpen: (entry: BrowserHistoryEntry) => void;
  onRemove: (url: string) => void;
  emptyText: string;
}) {
  if (entries.length === 0) {
    return <p className="browser-history-empty">{emptyText}</p>;
  }
  return (
    <ul className="browser-history-list">
      {entries.map((entry) => (
        <li key={entry.url} className="browser-history-row">
          <button
            type="button"
            className="browser-history-open"
            onClick={() => onOpen(entry)}
            title={entry.url}
            data-history-url={entry.url}
          >
            <Monogram domain={entry.host} size="sm" />
            <span className="browser-history-text">
              <strong>{entry.title}</strong>
              <span>
                {entry.host}
                <i>·</i>
                {timeAgo(entry.visitedAt, now)}
              </span>
            </span>
          </button>
          <button
            type="button"
            className="icon-btn icon-btn-sm icon-btn-danger browser-history-remove"
            onClick={(event) => {
              event.stopPropagation();
              onRemove(entry.url);
            }}
            title="Удалить из истории"
            aria-label={`Удалить «${entry.title}» из истории`}
          >
            <X size={14} />
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * Built-in browser window: a real embedded browser (desktop <webview> / web sandboxed <iframe>)
 * with an address bar, Back / Forward / Reload / Home, and a local-only history of recent pages.
 * The session, stack and history are stored in RuntimeState and survive restarts (never synced).
 */
export function BrowserWindow() {
  const snap = useDeck();
  const browser = snap.browser;
  const history = snap.browserHistory;
  const open = browser.open;
  const desktop = isDesktop();

  const [address, setAddress] = useState(browser.url || '');
  const [addressDirty, setAddressDirty] = useState(false);
  const [addressError, setAddressError] = useState('');
  const [fullscreen, setFullscreen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState<{ code: number; text: string; url: string } | null>(null);
  // Web only: the iframe did not finish loading in time (slow site, or embedding blocked with no load event).
  const [webSlow, setWebSlow] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const historyRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<WebviewElement | null>(null);
  const targetRef = useRef<string | null>(browser.target);

  const target = browser.target;
  const currentUrl = browser.url || target || '';
  const host = currentUrl ? domainOf(currentUrl) : '';
  // On the start page there is nothing ahead, while Back still returns to the last visited page.
  const canBack = browser.home ? browser.stack.length > 0 : browser.index > 0;
  const canForward = browser.home ? false : browser.index >= 0 && browser.index < browser.stack.length - 1;

  targetRef.current = target;

  // Follow the real page URL unless the user is in the middle of typing an address.
  useEffect(() => {
    if (!addressDirty) setAddress(browser.url || '');
  }, [browser.url, addressDirty]);

  // Every explicit navigation (address bar, history, back/forward) remounts the view:
  // clear local error/loading leftovers and keep the address bar in sync.
  useEffect(() => {
    setFailure(null);
    setAddressError('');
    setAddressDirty(false);
    setWebSlow(false);
    // The desktop <webview> reports loading through its own events; the web iframe has none,
    // so its loading overlay is tied to the navigation target/sequence.
    setLoading(!!target && !desktop);
  }, [target, browser.navSeq, desktop]);

  // Web iframe: <iframe> fires `load` even when the site refused to be framed (X-Frame-Options /
  // CSP frame-ancestors), and never fires it for a hung server. A timeout is the only observable
  // signal for the latter, so show an explicit panel instead of an endless empty frame.
  useEffect(() => {
    if (desktop || !open || !target || !loading) return;
    const timer = setTimeout(() => {
      setLoading(false);
      setWebSlow(true);
    }, WEB_FRAME_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [desktop, open, target, browser.navSeq, loading]);

  useEffect(() => {
    if (!open) {
      setHistoryOpen(false);
      setFullscreen(false);
      setFailure(null);
      setLoading(false);
      setWebSlow(false);
      return;
    }
    if (!target) {
      const timer = setTimeout(() => inputRef.current?.focus(), 40);
      return () => clearTimeout(timer);
    }
    return undefined;
    // Only react to opening; address-bar focus must not fight with the webview.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Keyboard shortcuts while the window is open: Ctrl+L / Esc.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'l') {
        event.preventDefault();
        setHistoryOpen(false);
        inputRef.current?.focus();
        inputRef.current?.select();
        return;
      }
      if (event.key === 'Escape') {
        if (historyOpen) setHistoryOpen(false);
        else if (fullscreen) setFullscreen(false);
        else deckStore.closeBrowser();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, historyOpen, fullscreen]);

  // Close the history dropdown on a click outside of it.
  useEffect(() => {
    if (!historyOpen) return;
    const onDown = (event: PointerEvent) => {
      if (!historyRef.current?.contains(event.target as Node)) setHistoryOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, [historyOpen]);

  // Desktop <webview> lifecycle: loading, failures, real URL / title tracking.
  useEffect(() => {
    if (!desktop || !open || !target) return;
    const view = viewRef.current;
    if (!view) return;
    const onStart = () => {
      setLoading(true);
      setFailure(null);
    };
    const onStop = () => setLoading(false);
    const onReady = () => setLoading(false);
    const onFail = (event: Event) => {
      const detail = (event as CustomEvent<FailDetail>).detail || {};
      if (detail.isMainFrame === false) return;
      if (detail.errorCode === ERR_ABORTED) return;
      setLoading(false);
      setFailure({
        code: detail.errorCode ?? -1,
        text: detail.errorDescription || 'Не удалось загрузить страницу',
        url: detail.validatedURL || targetRef.current || '',
      });
    };
    const syncUrl = (title?: string) => {
      try {
        const url = view.getURL();
        if (!isBrowserUrl(url)) return;
        const realTitle = typeof title === 'string' && title.trim() ? title : view.getTitle?.() || '';
        deckStore.syncBrowserLocation(url, realTitle);
      } catch {
        // webview may be mid-teardown
      }
    };
    const onNavigate = () => syncUrl();
    const onInPage = () => syncUrl();
    const onTitle = (event: Event) => {
      const detail = (event as CustomEvent<TitleDetail>).detail || {};
      syncUrl(detail.title);
    };
    view.addEventListener('did-start-loading', onStart);
    view.addEventListener('did-stop-loading', onStop);
    view.addEventListener('dom-ready', onReady);
    view.addEventListener('did-fail-load', onFail);
    view.addEventListener('did-navigate', onNavigate);
    view.addEventListener('did-navigate-in-page', onInPage);
    view.addEventListener('page-title-updated', onTitle);
    return () => {
      view.removeEventListener('did-start-loading', onStart);
      view.removeEventListener('did-stop-loading', onStop);
      view.removeEventListener('dom-ready', onReady);
      view.removeEventListener('did-fail-load', onFail);
      view.removeEventListener('did-navigate', onNavigate);
      view.removeEventListener('did-navigate-in-page', onInPage);
      view.removeEventListener('page-title-updated', onTitle);
    };
  }, [desktop, open, target, browser.navSeq]);

  const submitAddress = useCallback(
    (event?: FormEvent) => {
      event?.preventDefault();
      const prepared = prepareBrowserUrl(address);
      if (!prepared.ok) {
        setAddressError(prepared.error);
        return;
      }
      setAddressError('');
      setAddressDirty(false);
      setHistoryOpen(false);
      setFailure(null);
      if (!deckStore.navigateBrowser(address)) return;
      setAddress(prepared.url);
      inputRef.current?.blur();
    },
    [address],
  );

  const goBack = useCallback(() => {
    setFailure(null);
    if (!deckStore.stepBrowserHistory(-1)) return;
    setFailure(null);
  }, []);

  const goForward = useCallback(() => {
    setFailure(null);
    if (!deckStore.stepBrowserHistory(1)) return;
    setFailure(null);
  }, []);

  const reload = useCallback(() => {
    setFailure(null);
    setWebSlow(false);
    if (desktop && !failure && target) {
      const view = viewRef.current;
      if (view) {
        try {
          const url = view.getURL();
          if (url && url !== 'about:blank') {
            setLoading(true);
            view.reload();
            return;
          }
        } catch {
          // fall through to remount
        }
      }
    }
    deckStore.reloadBrowser();
  }, [desktop, failure, target]);

  const goHome = useCallback(() => {
    setHistoryOpen(false);
    setFailure(null);
    deckStore.goBrowserHome();
  }, []);

  const openEntry = useCallback((entry: BrowserHistoryEntry) => {
    setHistoryOpen(false);
    setFailure(null);
    deckStore.navigateBrowser(entry.url);
  }, []);

  const openInTab = useCallback(() => {
    if (!currentUrl) return;
    void openExternal(currentUrl).catch(() => {
      deckStore.toast('Не удалось открыть ссылку в браузере', 'warn');
    });
  }, [currentUrl]);

  const close = useCallback(() => {
    setHistoryOpen(false);
    setFullscreen(false);
    deckStore.closeBrowser();
  }, []);

  const suggestions = useMemo(() => SUGGESTIONS, []);

  if (!open) return null;

  return createPortal(
    <div className={cn('browser-layer', desktop && 'is-desktop')} data-testid="browser-layer">
      <div className="browser-scrim" onMouseDown={close} aria-hidden="true" />
      <section
        className={cn('browser-window', fullscreen && 'is-fullscreen')}
        role="dialog"
        aria-modal="true"
        aria-label="Встроенный браузер"
      >
        <div className="browser-toolbar">
          <div className="browser-nav">
            <button
              type="button"
              className="icon-btn icon-btn-sm browser-back"
              onClick={goBack}
              disabled={!canBack}
              title="Назад (Alt+←)"
              aria-label="Назад"
            >
              <ArrowLeft size={16} />
            </button>
            <button
              type="button"
              className="icon-btn icon-btn-sm browser-forward"
              onClick={goForward}
              disabled={!canForward}
              title="Вперёд (Alt+→)"
              aria-label="Вперёд"
            >
              <ArrowRight size={16} />
            </button>
            <button
              type="button"
              className="icon-btn icon-btn-sm browser-reload"
              onClick={reload}
              disabled={!target}
              title="Перезагрузить страницу"
              aria-label="Перезагрузить"
            >
              <RefreshCw size={15} className={cn(loading && 'spin')} />
            </button>
            <button
              type="button"
              className="icon-btn icon-btn-sm browser-home"
              onClick={goHome}
              title="Стартовая страница с недавними"
              aria-label="Стартовая страница"
            >
              <Home size={15} />
            </button>
          </div>

          <form className="browser-address-form" onSubmit={submitAddress} noValidate>
            <span className="browser-address-icon" aria-hidden="true">
              {browser.url && isBrowserUrl(browser.url) ? <Lock size={13} /> : <Search size={14} />}
            </span>
            <input
              ref={inputRef}
              className="browser-address"
              value={address}
              onChange={(event) => {
                setAddress(event.target.value);
                setAddressDirty(true);
                if (addressError) setAddressError('');
              }}
              onFocus={(event) => event.currentTarget.select()}
              placeholder="Введите адрес — например, example.com"
              aria-label="Адресная строка"
              spellCheck={false}
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              inputMode="url"
            />
            <button type="submit" className="btn btn-primary btn-sm browser-go">
              Перейти
            </button>
          </form>

          <div className="browser-actions">
            <div className="browser-history-wrap" ref={historyRef}>
              <button
                type="button"
                className={cn('btn btn-ghost btn-sm browser-history-btn', historyOpen && 'is-open')}
                onClick={() => setHistoryOpen((value) => !value)}
                aria-expanded={historyOpen}
                title="История и недавние страницы (хранится локально)"
              >
                <History size={14} />
                <span>История</span>
                {history.length > 0 && <b>{history.length}</b>}
              </button>
              {historyOpen && (
                <div className="browser-history-panel" role="dialog" aria-label="История браузера">
                  <div className="browser-history-head">
                    <span className="eyebrow">
                      <Clock size={12} /> Недавние страницы
                    </span>
                    {history.length > 0 && (
                      <button type="button" className="text-link browser-history-clear" onClick={() => deckStore.clearBrowserHistory()}>
                        Очистить
                      </button>
                    )}
                  </div>
                  <div className="browser-history-scroll">
                    <HistoryRows
                      entries={history.slice(0, 30)}
                      now={snap.now}
                      onOpen={openEntry}
                      onRemove={(url) => deckStore.removeBrowserHistory(url)}
                      emptyText="История пока пуста. Откройте любую страницу — она появится здесь."
                    />
                  </div>
                  <p className="browser-history-note">
                    <Lock size={11} /> Хранится только на этом устройстве и не синхронизируется.
                  </p>
                </div>
              )}
            </div>
            <button
              type="button"
              className="icon-btn icon-btn-sm browser-external"
              onClick={openInTab}
              disabled={!currentUrl}
              title="Открыть в системном браузере"
              aria-label="Открыть в системном браузере"
            >
              <ExternalLink size={15} />
            </button>
            <button
              type="button"
              className="icon-btn icon-btn-sm browser-fullscreen"
              onClick={() => setFullscreen((value) => !value)}
              title={fullscreen ? 'Свернуть окно (Esc)' : 'Развернуть на весь экран'}
              aria-label={fullscreen ? 'Свернуть окно' : 'Развернуть окно'}
            >
              {fullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            </button>
            <button
              type="button"
              className="icon-btn icon-btn-sm icon-btn-danger browser-close"
              onClick={close}
              title="Закрыть встроенный браузер"
              aria-label="Закрыть встроенный браузер"
            >
              <X size={17} />
            </button>
          </div>
        </div>

        {addressError && (
          <div className="browser-address-error" role="alert" data-browser-error="address">
            <TriangleAlert size={13} />
            {addressError}
          </div>
        )}

        <div className="browser-body">
          {!target ? (
            <div className="browser-start">
              <div className="browser-start-hero">
                <span className="browser-start-icon">
                  <Globe size={26} />
                </span>
                <div>
                  <div className="eyebrow">Встроенный браузер</div>
                  <h2>Куда отправимся?</h2>
                  <p>
                    Введите адрес в строке сверху или продолжите с недавней страницы. Вкладки, кнопки «назад» и «вперёд»
                    работают как в обычном браузере, а история остаётся на этом устройстве.
                  </p>
                </div>
              </div>

              {history.length === 0 ? (
                <div className="browser-start-empty">
                  <p className="eyebrow">Попробуйте открыть</p>
                  <div className="browser-suggestions">
                    {suggestions.map((item) => (
                      <button
                        key={item}
                        type="button"
                        className="browser-suggestion"
                        onClick={() => deckStore.navigateBrowser(item)}
                      >
                        <Globe size={14} />
                        {item}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="browser-start-recent">
                  <div className="browser-start-recent-head">
                    <span className="eyebrow">
                      <Clock size={12} /> Недавние страницы · {history.length}
                    </span>
                    <button type="button" className="text-link browser-history-clear" onClick={() => deckStore.clearBrowserHistory()}>
                      Очистить историю
                    </button>
                  </div>
                  <div className="browser-start-recent-scroll">
                    <HistoryRows
                      entries={history}
                      now={snap.now}
                      onOpen={openEntry}
                      onRemove={(url) => deckStore.removeBrowserHistory(url)}
                      emptyText="История пока пуста."
                    />
                  </div>
                </div>
              )}
            </div>
          ) : failure ? (
            <div className="embedded-failure browser-failure" role="alert" data-browser-error="load">
              <span className="embedded-failure-icon">
                <TriangleAlert size={22} />
              </span>
              <strong>Не удалось открыть страницу</strong>
              <p>
                {failure.text} (код {failure.code}). Проверьте адрес и подключение к сети:{' '}
                <code>{failure.url}</code>.
              </p>
              <div className="embedded-failure-actions">
                <button type="button" className="btn btn-primary btn-sm browser-retry" onClick={reload}>
                  <RefreshCw size={14} /> Повторить
                </button>
                <button type="button" className="btn btn-ghost btn-sm browser-open-external" onClick={openInTab}>
                  <ExternalLink size={14} /> Открыть в системном браузере
                </button>
              </div>
            </div>
          ) : desktop ? (
            <webview
              key={`browser-${browser.navSeq}`}
              ref={(node: HTMLElement | null) => {
                viewRef.current = node as WebviewElement | null;
              }}
              src={target}
              partition="persist:focus-apps"
              className="embedded-view browser-view"
            />
          ) : (
            <iframe
              key={`browser-${browser.navSeq}`}
              src={target}
              title="Встроенный браузер Focus Deck"
              className="embedded-view browser-view"
              sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals"
              referrerPolicy="no-referrer"
              allow="clipboard-write; fullscreen"
              data-sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals"
              onLoad={() => {
                setLoading(false);
                setWebSlow(false);
              }}
            />
          )}

          {!desktop && webSlow && target && !failure && (
            <div className="embedded-failure browser-failure browser-web-failure" role="alert" data-browser-error="web-timeout">
              <span className="embedded-failure-icon">
                <TriangleAlert size={22} />
              </span>
              <strong>Страница не открылась во встроенном окне</strong>
              <p>
                Сайт не ответил за 12 секунд. Возможно, он медленный или запрещает встраивание
                (X-Frame-Options / CSP frame-ancestors). В веб-версии страницы открываются во фрейме, поэтому
                такой сайт можно открыть только в системном браузере — в десктоп-приложении работает
                полноценное встроенное окно.
              </p>
              <div className="embedded-failure-actions">
                <button type="button" className="btn btn-primary btn-sm browser-retry" onClick={reload}>
                  <RefreshCw size={14} /> Повторить
                </button>
                <button type="button" className="btn btn-ghost btn-sm browser-open-external" onClick={openInTab}>
                  <ExternalLink size={14} /> Открыть в системном браузере
                </button>
              </div>
            </div>
          )}

          {target && loading && !failure && !webSlow && (
            <div className="embedded-loading browser-loading" aria-hidden="true">
              <span className="embedded-spinner" />
              Загружаем страницу…
            </div>
          )}

          {!desktop && target && !failure && !webSlow && (
            <div className="embedded-webhint browser-webhint" role="note">
              <ShieldAlert size={13} />
              <span>
                Если страница пустая, сайт запрещает встраивание (X-Frame-Options / CSP).{' '}
                <button type="button" className="browser-webhint-open" onClick={openInTab}>
                  Откройте в системном браузере
                </button>
                . В десктоп-версии работает полноценное встроенное окно.
              </span>
            </div>
          )}
        </div>

        <div className="browser-status">
          <span className="browser-status-site">
            {currentUrl ? (
              <>
                <Lock size={11} /> {host}
              </>
            ) : (
              <>
                <Home size={11} /> Стартовая страница
              </>
            )}
          </span>
          <span className="browser-status-title">{browser.title || (currentUrl ? 'Загрузка…' : 'История и недавние страницы')}</span>
          <span className="browser-status-local">Локальная история · не синхронизируется</span>
        </div>
      </section>
    </div>,
    document.body,
  );
}
