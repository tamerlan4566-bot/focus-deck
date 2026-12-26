import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ExternalLink,
  Maximize2,
  Minimize2,
  RefreshCw,
  ShieldAlert,
  TriangleAlert,
  X,
} from 'lucide-react';
import type { ExternalAppItem } from '../types';
import { deckStore } from '../state/store';
import { domainOf, monogramOf } from '../lib/domain';
import { isDesktop, openExternal } from '../lib/storage';
import { cn } from './ui';

interface WebviewElement extends HTMLElement {
  src: string;
  reload(): void;
  stop(): void;
  goBack(): void;
  canGoBack(): boolean;
  getURL(): string;
  loadURL(url: string): Promise<void>;
}

interface FailDetail {
  errorCode?: number;
  errorDescription?: string;
  validatedURL?: string;
  isMainFrame?: boolean;
}

interface NavDetail {
  url?: string;
}

const ERR_ABORTED = -3;

export function EmbeddedAppWindow({ app, onFullscreenChange }: { app: ExternalAppItem; onFullscreenChange?: (full: boolean) => void }) {
  const desktop = isDesktop();
  const host = domainOf(app.url);
  const [reloadKey, setReloadKey] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<{ code: number; text: string; url: string } | null>(null);
  const [canBack, setCanBack] = useState(false);
  const [currentUrl, setCurrentUrl] = useState(app.url);
  const viewRef = useRef<WebviewElement | null>(null);
  const loadedUrlRef = useRef(app.url);

  // A different app (or a new URL after editing) starts fresh.
  useEffect(() => {
    loadedUrlRef.current = app.url;
    setReloadKey((k) => k + 1);
    setFailure(null);
    setLoading(true);
    setCurrentUrl(app.url);
  }, [app.id, app.url]);

  useEffect(() => {
    onFullscreenChange?.(fullscreen);
  }, [fullscreen, onFullscreenChange]);

  useEffect(() => {
    return () => onFullscreenChange?.(false);
  }, [onFullscreenChange]);

  // Desktop: listen to <webview> lifecycle events. On the web the iframe is opaque
  // to us (cross-origin), so we only show the generic "site may refuse embedding" notice.
  useEffect(() => {
    if (!desktop) return;
    const view = viewRef.current;
    if (!view) return;
    const onStart = () => setLoading(true);
    const onStop = () => setLoading(false);
    const onFail = (event: Event) => {
      const detail = (event as CustomEvent<FailDetail>).detail || {};
      if (detail.isMainFrame === false) return;
      if (detail.errorCode === ERR_ABORTED) return;
      setLoading(false);
      setFailure({
        code: detail.errorCode ?? -1,
        text: detail.errorDescription || 'Не удалось загрузить страницу',
        url: detail.validatedURL || loadedUrlRef.current,
      });
    };
    const syncNav = () => {
      try {
        setCanBack(view.canGoBack());
        const url = view.getURL();
        if (url) setCurrentUrl(url);
      } catch {
        // webview may be mid-teardown
      }
    };
    view.addEventListener('did-start-loading', onStart);
    view.addEventListener('did-stop-loading', onStop);
    view.addEventListener('did-fail-load', onFail);
    view.addEventListener('did-navigate', syncNav);
    view.addEventListener('did-navigate-in-page', syncNav);
    view.addEventListener('dom-ready', () => setLoading(false));
    return () => {
      view.removeEventListener('did-start-loading', onStart);
      view.removeEventListener('did-stop-loading', onStop);
      view.removeEventListener('did-fail-load', onFail);
      view.removeEventListener('did-navigate', syncNav);
      view.removeEventListener('did-navigate-in-page', syncNav);
    };
  }, [desktop, reloadKey, app.id]);

  const reload = useCallback(() => {
    setFailure(null);
    setLoading(true);
    if (desktop) {
      const view = viewRef.current;
      if (view && !failure) {
        try {
          if (view.getURL() && view.getURL() !== 'about:blank') {
            view.reload();
            return;
          }
        } catch {
          // fall through to remount
        }
      }
    }
    setReloadKey((k) => k + 1);
  }, [desktop, failure]);

  const goBack = useCallback(() => {
    const view = viewRef.current;
    if (!view) return;
    try {
      if (view.canGoBack()) view.goBack();
    } catch {
      // ignore
    }
  }, []);

  const openInTab = useCallback(() => {
    void openExternal(currentUrl || app.url).catch(() => {
      deckStore.toast('Не удалось открыть ссылку в браузере', 'warn');
    });
  }, [app.url, currentUrl]);

  const close = useCallback(() => {
    setFullscreen(false);
    deckStore.closeEmbeddedApp();
  }, []);

  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setFullscreen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fullscreen]);

  return (
    <div className={cn('embedded-window', fullscreen && 'is-fullscreen')} data-app-id={app.id}>
      <div className="embedded-toolbar">
        <button type="button" className="icon-btn icon-btn-sm embedded-back" onClick={goBack} disabled={!canBack || !desktop} title="Назад" aria-label="Назад">
          <ArrowLeft size={15} />
        </button>
        <span className="embedded-mono">{monogramOf(app.name)}</span>
        <div className="embedded-info">
          <strong>{app.name}</strong>
          <span title={currentUrl || app.url}>
            {host}
            <i>·</i>
            {desktop ? 'встроенное окно' : 'iframe'}
          </span>
        </div>
        <div className="embedded-actions">
          <button type="button" className="icon-btn icon-btn-sm" onClick={reload} title="Перезагрузить" aria-label="Перезагрузить">
            <RefreshCw size={15} className={cn(loading && 'spin')} />
          </button>
          <button type="button" className="btn btn-ghost btn-sm embedded-tab-btn" onClick={openInTab} title="Открыть в системном браузере">
            <ExternalLink size={14} />
            <span>Во вкладке</span>
          </button>
          <button
            type="button"
            className="icon-btn icon-btn-sm"
            onClick={() => setFullscreen((v) => !v)}
            title={fullscreen ? 'Свернуть окно (Esc)' : 'Развернуть на весь экран'}
            aria-label={fullscreen ? 'Свернуть окно' : 'Развернуть окно'}
          >
            {fullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>
          <button type="button" className="icon-btn icon-btn-sm icon-btn-danger" onClick={close} title="Закрыть встроенное окно" aria-label="Закрыть встроенное окно">
            <X size={16} />
          </button>
        </div>
      </div>

      <div className="embedded-body">
        {desktop && loading && !failure && (
          <div className="embedded-loading" aria-hidden="true">
            <span className="embedded-spinner" />
            Загружаем {app.name}…
          </div>
        )}

        {failure ? (
          <div className="embedded-failure" role="alert">
            <span className="embedded-failure-icon"><TriangleAlert size={22} /></span>
            <strong>Не удалось открыть «{app.name}»</strong>
            <p>
              {failure.text} (код {failure.code}). Проверьте, что приложение запущено и доступно по адресу{' '}
              <code>{failure.url}</code>.
            </p>
            <div className="embedded-failure-actions">
              <button type="button" className="btn btn-primary btn-sm" onClick={reload}>
                <RefreshCw size={14} /> Повторить
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={openInTab}>
                <ExternalLink size={14} /> Открыть во вкладке
              </button>
            </div>
          </div>
        ) : desktop ? (
          <webview
            key={`${app.id}-${reloadKey}`}
            ref={(node: HTMLElement | null) => {
              viewRef.current = node as WebviewElement | null;
            }}
            src={app.url}
            partition="persist:focus-apps"
            className="embedded-view"
          />
        ) : (
          <iframe
            key={`${app.id}-${reloadKey}`}
            src={app.url}
            title={`${app.name} — встроенное приложение`}
            className="embedded-view"
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals"
            referrerPolicy="no-referrer"
            allow="clipboard-write; fullscreen"
          />
        )}

        {!desktop && !failure && (
          <div className="embedded-webhint">
            <ShieldAlert size={13} />
            <span>
              Сайт может запрещать встраивание. Если окно пустое — <button type="button" onClick={openInTab}>откройте во вкладке</button>.
              В десктоп-версии работает полноценное встроенное окно.
            </span>
          </div>
        )}
      </div>

    </div>
  );
}
