import { Localized } from '../state/language';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Globe,
  Lock,
  MonitorSmartphone,
  MonitorUp,
  Pencil,
  Plus,
  X,
} from 'lucide-react';
import { deckStore, useDeck } from '../state/store';
import { isAlive, type ExternalAppItem } from '../types';
import { domainOf, isValidHttpUrl, monogramOf, normalizeAppUrl, titleFromUrl } from '../lib/domain';
import { isDesktop, openExternal } from '../lib/storage';
import { EmbeddedAppWindow } from './EmbeddedAppWindow';
import { cn } from './ui';

const COLLAPSE_KEY = 'fd:external-collapsed';

function readCollapsed(): boolean {
  try {
    return window.localStorage.getItem(COLLAPSE_KEY) === '1';
  } catch {
    return false;
  }
}

function guessName(rawUrl: string): string {
  const url = normalizeAppUrl(rawUrl);
  if (!isValidHttpUrl(url)) return '';
  return titleFromUrl(url).slice(0, 60);
}

export function ExternalAppCard() {
  const snap = useDeck();
  const desktop = isDesktop();
  const apps = useMemo(
    () => Object.values(snap.doc.apps || {}).filter(isAlive).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0)),
    [snap.doc.apps],
  );
  const embeddedApp = snap.embeddedAppId ? apps.find((a) => a.id === snap.embeddedAppId) || null : null;

  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<boolean>(() => readCollapsed());
  const [fullscreen, setFullscreen] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(COLLAPSE_KEY, collapsed ? '1' : '0');
    } catch {
      // ignore storage failures
    }
  }, [collapsed]);

  // If the app being edited was removed (here or on another device), leave edit mode.
  useEffect(() => {
    if (editingId && !apps.some((a) => a.id === editingId)) {
      setEditingId(null);
      setName('');
      setUrl('');
    }
  }, [apps, editingId]);

  const resetForm = useCallback(() => {
    setEditingId(null);
    setName('');
    setUrl('');
  }, []);

  const startEdit = (app: ExternalAppItem) => {
    setEditingId(app.id);
    setName(app.name);
    setUrl(app.url);
    setCollapsed(false);
    nameRef.current?.focus();
  };

  /** Validates the form and creates/updates the app. Returns the saved app (or null on error). */
  const persist = (openInEmbedded: boolean): ExternalAppItem | null => {
    const rawUrl = url.trim();
    if (!rawUrl) {
      deckStore.toast('Укажите ссылку на приложение — например, http://127.0.0.1:8080/', 'warn');
      return null;
    }
    const normalized = normalizeAppUrl(rawUrl);
    if (!isValidHttpUrl(normalized)) {
      deckStore.toast('Ссылка должна начинаться с http:// или https://', 'warn');
      return null;
    }
    const finalName = name.trim().slice(0, 60) || guessName(normalized) || 'Приложение';

    if (editingId && apps.some((a) => a.id === editingId)) {
      deckStore.updateApp(editingId, { name: finalName, url: normalized });
      const saved = deckStore.getSnapshot().doc.apps[editingId];
      if (!isAlive(saved)) return null;
      if (openInEmbedded) {
        deckStore.openEmbeddedApp(editingId);
        deckStore.toast(`«${saved.name}» открыто во встроенном окне${desktop ? '' : ' (iframe)'}`, 'info');
      }
      resetForm();
      return saved;
    }

    const id = deckStore.addApp({ name: finalName, url: normalized });
    if (!id) return null;
    const saved = deckStore.getSnapshot().doc.apps[id];
    if (openInEmbedded) deckStore.openEmbeddedApp(id);
    resetForm();
    return isAlive(saved) ? saved : null;
  };

  const openEmbedded = () => {
    persist(true);
  };

  const openInTab = () => {
    const rawUrl = url.trim();
    if (!rawUrl) {
      deckStore.toast('Укажите ссылку на приложение — например, http://127.0.0.1:8080/', 'warn');
      return;
    }
    // Remember the app in the connected list, but do not replace the embedded window.
    const saved = persist(false);
    if (!saved) return;
    void openExternal(saved.url).catch(() => deckStore.toast('Не удалось открыть ссылку в браузере', 'warn'));
  };

  const openChip = (app: ExternalAppItem) => {
    startEdit(app);
    if (deckStore.openEmbeddedApp(app.id)) setCollapsed(false);
  };

  const removeChip = (app: ExternalAppItem) => {
    deckStore.removeApp(app.id);
  };

  const addAnother = () => {
    resetForm();
    setCollapsed(false);
    nameRef.current?.focus();
  };

  const editingApp = editingId ? apps.find((a) => a.id === editingId) || null : null;

  return (
    <section className={cn('card external-card', collapsed && 'is-collapsed', embeddedApp && 'has-window')} aria-label="Внешнее приложение">
      <div className="card-head external-head">
        <div>
          <div className="eyebrow"><Localized text={"Внешнее приложение"} /></div>
          <h2 className="card-title"><Localized text={"Встроенные окна"} /></h2>
        </div>
        <div className="external-head-actions">
          <span className={cn('external-badge', desktop ? 'is-desktop' : 'is-web')} title={desktop ? 'Приложения открываются в изолированном встроенном окне' : 'В веб-версии приложения открываются через iframe'}>
            <MonitorSmartphone size={13} />
            {desktop ? 'Встроено' : 'iframe-режим'}
          </span>
          <button
            type="button"
            className="btn btn-ghost btn-sm external-collapse-btn"
            onClick={() => setCollapsed((v) => !v)}
            aria-expanded={!collapsed}
            title={collapsed ? 'Показать форму и список приложений' : 'Свернуть форму и список приложений'}
          >
            {collapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
            {collapsed ? 'Развернуть' : 'Свернуть'}
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="external-form-wrap">
          <div className="external-form">
            <label className="external-field">
              <span className="external-label"><Localized text={"Название"} /></span>
              <input
                ref={nameRef}
                className="external-input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="AI Tracker"
                maxLength={60}
                aria-label="Название приложения"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') openEmbedded();
                }}
              />
            </label>
            <label className="external-field external-field-url">
              <span className="external-label"><Localized text={"Ссылка"} /></span>
              <input
                className="external-input mono-input"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="http://127.0.0.1:8080/"
                inputMode="url"
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
                aria-label="Ссылка на приложение"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') openEmbedded();
                }}
              />
            </label>
          </div>

          <div className="external-actions">
            <button type="button" className="btn external-open-btn" onClick={openEmbedded}>
              <MonitorUp size={16} />
              {editingApp ? 'Сохранить и открыть в окне' : 'Открыть в встроенном окне'}
            </button>
            <button type="button" className="btn btn-ghost external-tab-action" onClick={openInTab}>
              <ExternalLink size={15} />
              <Localized text={"Открыть во вкладке"} />
            </button>
            {editingApp && (
              <button type="button" className="btn btn-ghost external-cancel-edit" onClick={resetForm} title="Выйти из редактирования">
                <X size={14} />
                <Localized text={"Новое приложение"} />
              </button>
            )}
            <span className="external-hint">
              <Lock size={12} />
              только http / https
            </span>
          </div>

          <div className="external-connected">
            <div className="external-connected-head">
              <span className="external-label">
                <Localized text={"Подключённые приложения"} /> <b>{apps.length}</b>
              </span>
              {apps.length > 0 && !editingApp && (
                <button type="button" className="text-link external-add-another" onClick={addAnother}>
                  <Plus size={13} /> Ещё
                </button>
              )}
            </div>
            {apps.length === 0 ? (
              <p className="external-empty">
                Пока ничего не подключено. Укажите название и ссылку — например, локальный AI Tracker на <code>http://127.0.0.1:8080/</code> — и откройте его прямо внутри Focus Deck.
              </p>
            ) : (
              <div className="external-chips">
                {apps.map((app) => {
                  const active = embeddedApp?.id === app.id;
                  const host = domainOf(app.url) || app.url;
                  return (
                    <div
                      key={app.id}
                      className={cn('app-chip', active && 'is-active', editingId === app.id && 'is-editing')}
                      data-app-id={app.id}
                    >
                      <button type="button" className="app-chip-main" onClick={() => openChip(app)} title={`Открыть ${app.name} во встроенном окне`}>
                        <span className="app-chip-mono">{monogramOf(app.name)}</span>
                        <span className="app-chip-text">
                          <strong>{app.name}</strong>
                          <span>
                            {host}
                            {active && (
                              <>
                                <i>·</i>
                                <em>в окне</em>
                              </>
                            )}
                          </span>
                        </span>
                      </button>
                      <button
                        type="button"
                        className="icon-btn icon-btn-sm app-chip-browser"
                        onClick={() => deckStore.openBrowser(app.url)}
                        title="Открыть во встроенном браузере (адресная строка и история)"
                        aria-label={`Открыть ${app.name} во встроенном браузере`}
                      >
                        <Globe size={13} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn icon-btn-sm app-chip-edit"
                        onClick={() => startEdit(app)}
                        title="Изменить название или ссылку"
                        aria-label={`Изменить ${app.name}`}
                      >
                        <Pencil size={13} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn icon-btn-sm icon-btn-danger app-chip-remove"
                        onClick={() => removeChip(app)}
                        title="Отключить приложение"
                        aria-label={`Отключить ${app.name}`}
                      >
                        <X size={15} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {embeddedApp && (
        <EmbeddedAppWindow
          app={embeddedApp}
          onFullscreenChange={setFullscreen}
        />
      )}

      {collapsed && !embeddedApp && apps.length > 0 && (
        <div className="external-chips external-chips-collapsed">
          {apps.map((app) => (
            <div key={app.id} className="app-chip">
              <button type="button" className="app-chip-main" onClick={() => openChip(app)} title={`Открыть ${app.name}`}>
                <span className="app-chip-mono">{monogramOf(app.name)}</span>
                <span className="app-chip-text">
                  <strong>{app.name}</strong>
                  <span>{domainOf(app.url) || app.url}</span>
                </span>
              </button>
            </div>
          ))}
        </div>
      )}

      {fullscreen && <span className="embedded-fullscreen-backdrop" aria-hidden="true" />}
    </section>
  );
}
