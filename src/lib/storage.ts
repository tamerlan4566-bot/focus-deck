import type { AppInfo, DesktopCommand, OsKind, RuntimeState, StoredWorkspace, TrayState } from '../types';
import { detectOsKind } from './downloads';

export const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '1.4.0';

export interface RadarFetchResult {
  ok: boolean;
  status: number;
  text: string;
  finalUrl: string;
}

export interface DesktopBridge {
  isDesktop: true;
  toggleMiniTimer(): Promise<boolean>;
  setFullscreen(active: boolean): Promise<boolean>;
  onFullscreenChange(handler: (active: boolean) => void): () => void;
  getAppInfo(): Promise<{ os: string; osKind: OsKind; version: string; dbPath: string; webUrl: string }>;
  loadWorkspace(): Promise<StoredWorkspace | null>;
  saveWorkspace(record: StoredWorkspace): Promise<void>;
  loadRuntime(): Promise<RuntimeState | null>;
  saveRuntime(runtime: RuntimeState): Promise<void>;
  openExternal(url: string): Promise<void>;
  openWebPair(url: string): Promise<void>;
  radarFetch(url: string): Promise<RadarFetchResult>;
  saveTextFile(defaultName: string, content: string): Promise<{ saved: boolean; path?: string }>;
  setWorkspaceCode(code: string): Promise<void>;
  /** Desktop-only: tray menu / global hotkey commands coming from the main process. */
  onCommand(handler: (command: DesktopCommand) => void): () => void;
  /** Desktop-only: mirrors the local timer into the tray tooltip and menu. */
  updateTray(state: TrayState): Promise<void>;
}

declare global {
  interface Window {
    focusDeck?: DesktopBridge;
  }
}

export const PUBLIC_WEB_URL = 'https://tamerlan4566-bot.github.io/focus-deck/';

const IDB_NAME = 'focusdeck';
const IDB_STORE = 'kv';
const IDB_VERSION = 1;
const LS_WS = 'focusdeck.workspace.v2';
const LS_RT = 'focusdeck.runtime.v2';

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB недоступен'));
      return;
    }
    const request = indexedDB.open(IDB_NAME, IDB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Не удалось открыть IndexedDB'));
  });
}

async function idbGet<T>(key: string): Promise<T | null> {
  const db = await openIdb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readonly');
    const req = tx.objectStore(IDB_STORE).get(key);
    req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
    req.onerror = () => reject(req.error);
    tx.oncomplete = () => db.close();
  });
}

async function idbSet<T>(key: string, value: T): Promise<void> {
  const db = await openIdb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(value, key);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
    tx.onabort = () => {
      db.close();
      reject(tx.error);
    };
  });
}

let backend: 'idb' | 'ls' | null = null;

async function ensureWebBackend(): Promise<'idb' | 'ls'> {
  if (backend) return backend;
  try {
    await idbGet('__probe__');
    backend = 'idb';
  } catch {
    backend = 'ls';
  }
  return backend;
}

export function isDesktop(): boolean {
  return typeof window !== 'undefined' && !!window.focusDeck?.isDesktop;
}

export function currentWebUrl(): string {
  if (typeof window === 'undefined') return PUBLIC_WEB_URL;
  if (window.location.protocol === 'http:' || window.location.protocol === 'https:') {
    return `${window.location.origin}${window.location.pathname}`;
  }
  return PUBLIC_WEB_URL;
}

export async function getAppInfo(): Promise<AppInfo> {
  if (isDesktop() && window.focusDeck) {
    const info = await window.focusDeck.getAppInfo();
    return {
      platform: 'desktop',
      os: info.os,
      osKind: info.osKind || 'unknown',
      version: info.version,
      dbPath: info.dbPath,
      storageKind: 'SQLite (node:sqlite, WAL)',
      webUrl: info.webUrl,
    };
  }
  const kind = await ensureWebBackend();
  return {
    platform: 'web',
    os: typeof navigator !== 'undefined' ? navigator.platform : 'web',
    osKind: detectOsKind(),
    version: APP_VERSION,
    storageKind: kind === 'idb' ? 'IndexedDB' : 'localStorage',
    webUrl: currentWebUrl(),
  };
}

export async function loadStoredWorkspace(): Promise<StoredWorkspace | null> {
  if (isDesktop() && window.focusDeck) {
    const record = await window.focusDeck.loadWorkspace();
    if (!record || !record.doc || !record.workspaceCode) return null;
    return record;
  }
  const kind = await ensureWebBackend();
  try {
    if (kind === 'idb') return await idbGet<StoredWorkspace>('workspace');
    const raw = localStorage.getItem(LS_WS);
    return raw ? (JSON.parse(raw) as StoredWorkspace) : null;
  } catch {
    return null;
  }
}

export async function saveStoredWorkspace(record: StoredWorkspace): Promise<void> {
  if (isDesktop() && window.focusDeck) {
    await window.focusDeck.saveWorkspace(record);
    return;
  }
  const kind = await ensureWebBackend();
  if (kind === 'idb') {
    await idbSet('workspace', record);
  } else {
    localStorage.setItem(LS_WS, JSON.stringify(record));
  }
}

export async function loadStoredRuntime(): Promise<RuntimeState | null> {
  if (isDesktop() && window.focusDeck) return window.focusDeck.loadRuntime();
  const kind = await ensureWebBackend();
  try {
    if (kind === 'idb') return await idbGet<RuntimeState>('runtime');
    const raw = localStorage.getItem(LS_RT);
    return raw ? (JSON.parse(raw) as RuntimeState) : null;
  } catch {
    return null;
  }
}

export async function saveStoredRuntime(runtime: RuntimeState): Promise<void> {
  if (isDesktop() && window.focusDeck) {
    await window.focusDeck.saveRuntime(runtime);
    return;
  }
  const kind = await ensureWebBackend();
  if (kind === 'idb') {
    await idbSet('runtime', runtime);
  } else {
    localStorage.setItem(LS_RT, JSON.stringify(runtime));
  }
}

export async function openExternal(url: string): Promise<void> {
  if (isDesktop() && window.focusDeck) {
    await window.focusDeck.openExternal(url);
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

export async function openWebWithCode(url: string): Promise<void> {
  if (isDesktop() && window.focusDeck) {
    await window.focusDeck.openWebPair(url);
  } else {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}

export async function saveTextFile(defaultName: string, content: string, mime = 'application/json'): Promise<boolean> {
  if (isDesktop() && window.focusDeck) {
    const result = await window.focusDeck.saveTextFile(defaultName, content);
    return result.saved;
  }
  const blob = new Blob([content], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = defaultName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  return true;
}

export async function desktopRadarFetch(url: string): Promise<RadarFetchResult> {
  if (isDesktop() && window.focusDeck) return window.focusDeck.radarFetch(url);
  throw new Error('Доступно только в десктопном приложении');
}
