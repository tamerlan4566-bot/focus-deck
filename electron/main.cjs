'use strict';

const { app, BrowserWindow, ipcMain, dialog, shell, Menu, nativeTheme, Tray, globalShortcut, nativeImage, session } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { DatabaseSync } = require('node:sqlite');

const PUBLIC_WEB_URL = 'https://tamerlan4566-bot.github.io/focus-deck/';
const DEV_URL = process.env.FD_DEV_URL || '';
const APP_NAME = 'Focus Deck';

app.setName(APP_NAME);
if (process.platform === 'win32') app.setAppUserModelId('app.focusdeck.desktop');
// Isolated profile for automated checks; normal launches keep the default userData directory.
if (process.env.FD_USER_DATA) {
  app.setPath('userData', path.resolve(process.env.FD_USER_DATA));
}

let db = null;
let dbPath = '';
let mainWindow = null;
let tray = null;
let appSession = null;
let currentWorkspaceCode = '';
const trayState = { mode: 'focus', running: false, remainingSec: 1500 };
let trayMenuKey = '';
const TIMER_LABELS = { focus: 'Фокус', break: 'Перерыв', longBreak: 'Отдых' };

// Test-only diagnostics: when FD_QA_LOG is set, the main process appends structured events
// (webview attach decisions, guest hardening, blocked navigations, certificate errors) to that file.
// FD_QA_BLOCK_EXTERNAL keeps automated checks from launching the user's real default browser.
// Neither variable is set in normal launches, so production behaviour is unchanged.
const QA_LOG = process.env.FD_QA_LOG || '';
const QA_BLOCK_EXTERNAL = process.env.FD_QA_BLOCK_EXTERNAL === '1';
function qaLog(event, data = {}) {
  if (!QA_LOG) return;
  try {
    fs.appendFileSync(QA_LOG, `${JSON.stringify({ at: Date.now(), event, ...data })}\n`);
  } catch {
    // diagnostics must never affect the app
  }
}

/** Opens an http(s) URL in the system browser. Rejects everything else. */
async function openExternalUrl(url) {
  if (!isHttpUrl(url)) return false;
  if (QA_BLOCK_EXTERNAL) {
    qaLog('external-open', { url, blockedInQa: true });
    return true;
  }
  await shell.openExternal(url);
  return true;
}

// ------------------------------------------------------------------ database

function openDatabase() {
  const dir = app.getPath('userData');
  fs.mkdirSync(dir, { recursive: true });
  dbPath = path.join(dir, 'focusdeck.sqlite');
  db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA busy_timeout = 4000;
    CREATE TABLE IF NOT EXISTS kv (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);
}

function kvGet(key) {
  if (!db) return null;
  try {
    const row = db.prepare('SELECT value FROM kv WHERE key = ?').get(key);
    if (!row || typeof row.value !== 'string') return null;
    return JSON.parse(row.value);
  } catch (err) {
    console.warn(`[Focus Deck] kvGet(${key}) failed:`, err && err.message);
    return null;
  }
}

function kvSet(key, value) {
  if (!db) return;
  const stmt = db.prepare(
    'INSERT INTO kv (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
  );
  stmt.run(key, JSON.stringify(value), Date.now());
}

// ------------------------------------------------------------------- helpers

function isHttpUrl(value) {
  if (typeof value !== 'string') return false;
  try {
    const u = new URL(value);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function isAllowedPairUrl(value) {
  if (typeof value !== 'string') return false;
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    if (u.protocol === 'http:') return u.hostname === '127.0.0.1' || u.hostname === 'localhost';
    return u.hostname === 'tamerlan4566-bot.github.io' || u.hostname === 'github.com' || u.hostname.endsWith('.github.io');
  } catch {
    return false;
  }
}

function safeFileName(name, fallback) {
  const base = typeof name === 'string' ? path.basename(name).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').trim() : '';
  return base || fallback;
}

// ------------------------------------------------------------- tray & hotkeys

function formatTrayTime(totalSeconds) {
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(sec).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function sendCommand(command) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('fd:command', command);
}

function buildTrayMenu() {
  const label = TIMER_LABELS[trayState.mode] || 'Таймер';
  const time = formatTrayTime(trayState.remainingSec);
  const statusText = trayState.running ? `${label} · ${time}` : `${label} · ${time} (пауза)`;
  return Menu.buildFromTemplate([
    { label: statusText, enabled: false },
    { label: trayState.running ? 'Пауза' : 'Запустить таймер', click: () => sendCommand('timer-toggle') },
    { label: 'Сбросить таймер', click: () => sendCommand('timer-reset') },
    { type: 'separator' },
    { label: 'Показать Focus Deck', click: () => showMainWindow() },
    { label: 'Скрыть в трей', click: () => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.hide(); } },
    { type: 'separator' },
    { label: 'Ctrl+Shift+Space — старт / пауза', enabled: false },
    { label: 'Выйти из Focus Deck', click: () => app.quit() },
  ]);
}

function applyTrayState(next, force = false) {
  if (next && typeof next === 'object') {
    if (['focus', 'break', 'longBreak'].includes(next.mode)) trayState.mode = next.mode;
    trayState.running = !!next.running;
    if (Number.isFinite(next.remainingSec)) trayState.remainingSec = Math.max(0, Math.round(next.remainingSec));
  }
  if (!tray) return;
  const label = TIMER_LABELS[trayState.mode] || 'Таймер';
  const time = formatTrayTime(trayState.remainingSec);
  tray.setToolTip(`Focus Deck — ${label} ${time}${trayState.running ? '' : ' · пауза'}`);
  // Rebuild the menu every few seconds (or on state change) so the countdown stays fresh
  // without recreating the native menu on every single tick.
  const key = `${trayState.mode}|${trayState.running ? 1 : 0}|${Math.floor(trayState.remainingSec / 5)}`;
  if (force || key !== trayMenuKey) {
    trayMenuKey = key;
    tray.setContextMenu(buildTrayMenu());
  }
}

function createTray() {
  if (tray) return;
  const candidates = [
    path.join(__dirname, '..', 'dist', 'icons', 'icon-192.png'),
    path.join(__dirname, '..', 'build-assets', 'icon.ico'),
  ];
  const source = candidates.find((candidate) => fs.existsSync(candidate));
  if (!source) return;
  try {
    let icon = nativeImage.createFromPath(source);
    if (icon.isEmpty()) return;
    icon = icon.resize({ width: 16, height: 16, quality: 'best' });
    tray = new Tray(icon);
    tray.on('click', () => showMainWindow());
    tray.on('double-click', () => showMainWindow());
    tray.setToolTip('Focus Deck');
    applyTrayState(trayState, true);
  } catch (err) {
    console.warn('[Focus Deck] tray unavailable:', err && err.message);
    tray = null;
  }
}

// ----------------------------------------------------------------------- ipc

function registerIpc() {
  ipcMain.handle('fd:app-info', () => ({
    os: `${process.platform === 'win32' ? 'Windows' : process.platform === 'darwin' ? 'macOS' : 'Linux'} ${process.arch}`,
    version: app.getVersion(),
    dbPath,
    webUrl: PUBLIC_WEB_URL,
  }));

  ipcMain.handle('fd:load-workspace', () => {
    const record = kvGet('workspace');
    if (!record || typeof record !== 'object' || !record.doc || !record.workspaceCode) return null;
    return record;
  });

  ipcMain.handle('fd:save-workspace', (_event, record) => {
    if (!record || typeof record !== 'object' || !record.doc || typeof record.workspaceCode !== 'string') {
      throw new Error('Некорректная запись рабочего пространства');
    }
    kvSet('workspace', record);
  });

  ipcMain.handle('fd:load-runtime', () => {
    const runtime = kvGet('runtime');
    return runtime && typeof runtime === 'object' ? runtime : null;
  });

  ipcMain.handle('fd:save-runtime', (_event, runtime) => {
    if (!runtime || typeof runtime !== 'object') return;
    kvSet('runtime', runtime);
  });

  ipcMain.handle('fd:open-external', async (_event, url) => {
    if (!isHttpUrl(url)) throw new Error('Разрешены только http(s)-ссылки');
    await openExternalUrl(url);
  });

  ipcMain.handle('fd:open-web-pair', async (_event, url) => {
    if (!isAllowedPairUrl(url)) throw new Error('Недопустимый адрес веб-версии');
    await shell.openExternal(url);
  });

  ipcMain.handle('fd:radar-fetch', async (_event, url) => {
    if (!isHttpUrl(url)) throw new Error('Нужна корректная http(s)-ссылка');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 14000);
    try {
      const res = await fetch(url, {
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) FocusDeck/1.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'ru-RU,ru;q=0.9,en;q=0.8',
        },
      });
      const type = (res.headers.get('content-type') || '').toLowerCase();
      if (type && !type.includes('html') && !type.includes('xml') && !type.includes('text/plain') && !type.includes('json')) {
        throw new Error(`Страница вернула не текст (${type.split(';')[0]})`);
      }
      const length = Number(res.headers.get('content-length') || 0);
      if (length > 3_000_000) throw new Error('Страница слишком большая для снимка (больше 3 МБ)');
      const text = await res.text();
      return {
        ok: res.ok,
        status: res.status,
        text: text.slice(0, 3_000_000),
        finalUrl: res.url || url,
      };
    } catch (err) {
      if (err && err.name === 'AbortError') throw new Error('Страница не ответила за 14 секунд');
      throw new Error(err && err.message ? err.message : 'Не удалось загрузить страницу');
    } finally {
      clearTimeout(timer);
    }
  });

  ipcMain.handle('fd:save-file', async (_event, defaultName, content) => {
    if (typeof content !== 'string') throw new Error('Некорректное содержимое файла');
    const fallback = 'focus-deck-export.txt';
    const safeName = safeFileName(defaultName, fallback);
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Сохранить файл Focus Deck',
      defaultPath: path.join(app.getPath('downloads'), safeName),
      buttonLabel: 'Сохранить',
      filters: safeName.endsWith('.csv')
        ? [{ name: 'Таблица CSV', extensions: ['csv'] }]
        : [{ name: 'Резервная копия JSON', extensions: ['json'] }],
    });
    if (result.canceled || !result.filePath) return { saved: false };
    await fs.promises.writeFile(result.filePath, content, 'utf8');
    return { saved: true, path: result.filePath };
  });

  ipcMain.handle('fd:set-workspace-code', (_event, code) => {
    if (typeof code !== 'string') return;
    currentWorkspaceCode = code;
    kvSet('meta.workspaceCode', code);
  });

  ipcMain.handle('fd:tray-state', (_event, state) => {
    if (!state || typeof state !== 'object') return;
    applyTrayState(state);
  });
}

// -------------------------------------------------------------------- window

function createWindow() {
  nativeTheme.themeSource = 'dark';

  const iconPath = path.join(__dirname, '..', 'build-assets', 'icon.ico');
  mainWindow = new BrowserWindow({
    width: 1460,
    height: 940,
    minWidth: 1020,
    minHeight: 700,
    show: false,
    title: APP_NAME,
    backgroundColor: '#060a09',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#080d0c',
      symbolColor: '#b6c7c1',
      height: 64,
    },
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
      // Connected apps are embedded through a hardened <webview> (see will-attach-webview).
      webviewTag: true,
    },
  });

  Menu.setApplicationMenu(null);

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  const distIndex = path.join(__dirname, '..', 'dist', 'index.html');
  const devUrl = DEV_URL || (!app.isPackaged && !fs.existsSync(distIndex) ? 'http://127.0.0.1:5173' : '');
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadURL(pathToFileURL(distIndex).toString());
  }

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    qaLog('window-popup', { url });
    if (isHttpUrl(url)) void openExternalUrl(url).catch(() => {});
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    const current = mainWindow.webContents.getURL();
    if (url === current) return;
    if (devUrl && url.startsWith(devUrl)) return;
    event.preventDefault();
    qaLog('window-navigate-blocked', { url });
    if (isHttpUrl(url) && url !== current) void openExternalUrl(url).catch(() => {});
  });

  // Embedded external apps: only http(s), always sandboxed, no preload, dedicated persistent session.
  mainWindow.webContents.on('will-attach-webview', (event, webPreferences, params) => {
    if (!isHttpUrl(params.src)) {
      qaLog('webview-blocked', { src: String(params.src || '') });
      event.preventDefault();
      return;
    }
    delete webPreferences.preload;
    webPreferences.nodeIntegration = false;
    webPreferences.nodeIntegrationInSubFrames = false;
    webPreferences.nodeIntegrationInWorker = false;
    webPreferences.contextIsolation = true;
    webPreferences.sandbox = true;
    webPreferences.webSecurity = true;
    webPreferences.allowRunningInsecureContent = false;
    webPreferences.webviewTag = false;
    webPreferences.spellcheck = false;
    webPreferences.navigateOnDragDrop = false;
    // The guest's session comes from webPreferences; params is kept in sync for logs/tools that read it.
    webPreferences.partition = APP_PARTITION;
    params.partition = APP_PARTITION;
    qaLog('webview-attach', {
      src: params.src,
      partition: params.partition,
      preload: webPreferences.preload ?? null,
      nodeIntegration: webPreferences.nodeIntegration,
      nodeIntegrationInSubFrames: webPreferences.nodeIntegrationInSubFrames,
      nodeIntegrationInWorker: webPreferences.nodeIntegrationInWorker,
      contextIsolation: webPreferences.contextIsolation,
      sandbox: webPreferences.sandbox,
      webSecurity: webPreferences.webSecurity,
      allowRunningInsecureContent: webPreferences.allowRunningInsecureContent,
      webviewTag: webPreferences.webviewTag,
    });
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// ------------------------------------------------------ embedded app hardening

const APP_PARTITION = 'persist:focus-apps';

function hardenGuest(contents) {
  qaLog('guest-created', { id: contents.id, appPartition: !!appSession && contents.session === appSession });
  // External pages open new windows in the system browser; never as extra Electron windows.
  contents.setWindowOpenHandler(({ url }) => {
    qaLog('guest-popup', { url });
    if (isHttpUrl(url)) void openExternalUrl(url).catch(() => {});
    return { action: 'deny' };
  });
  // Guests may navigate among http(s) pages (logins, redirects). Renderer-initiated navigations that
  // Electron reports are restricted to http(s); the file:// scheme is additionally disabled for the
  // whole app session below, which also covers programmatic webview.loadURL() (it skips will-navigate).
  contents.on('will-navigate', (event, url) => {
    if (!isHttpUrl(url)) {
      qaLog('guest-navigate-blocked', { url });
      event.preventDefault();
    }
  });
  contents.on('will-redirect', (event, url) => {
    if (!isHttpUrl(url)) {
      qaLog('guest-redirect-blocked', { url });
      event.preventDefault();
    }
  });
}

function setupAppSession() {
  const ses = session.fromPartition(APP_PARTITION);
  appSession = ses;
  // Connected apps get a browser-like session, minus privileged permissions and without local file access.
  const allowed = new Set(['clipboard-sanitized-write', 'fullscreen']);
  ses.setPermissionRequestHandler((_wc, permission, callback) => {
    const ok = allowed.has(permission);
    qaLog('permission-request', { permission, allowed: ok });
    callback(ok);
  });
  ses.setPermissionCheckHandler((_wc, permission) => allowed.has(permission));
  // file:// is disabled for the embedded-app session: even a programmatic webview.loadURL('file://…')
  // from the app renderer (which bypasses will-navigate) cannot read local files in a guest.
  try {
    ses.protocol.handle('file', (request) => {
      qaLog('guest-request-blocked', { url: request.url, scheme: 'file' });
      return new Response('Локальные файлы недоступны во встроенных приложениях', {
        status: 403,
        headers: { 'content-type': 'text/plain; charset=utf-8' },
      });
    });
  } catch (err) {
    qaLog('guest-protocol-error', { message: String((err && err.message) || err) });
  }
}

function registerHotkeys() {
  try {
    globalShortcut.register('CommandOrControl+Shift+Space', () => sendCommand('timer-toggle'));
  } catch (err) {
    console.warn('[Focus Deck] global shortcut unavailable:', err && err.message);
  }
}

// ----------------------------------------------------------------- lifecycle

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  // Certificate errors are never bypassed: the app shell and every guest page reject invalid,
  // expired or self-signed certificates (Electron default, made explicit for auditability).
  app.on('certificate-error', (event, webContents, url, error, _certificate, callback, isMainFrame) => {
    event.preventDefault();
    callback(false);
    qaLog('certificate-error', { url, error, type: webContents.getType(), isMainFrame: !!isMainFrame });
  });

  app.whenReady().then(() => {
    try {
      openDatabase();
    } catch (err) {
      dialog.showErrorBox(APP_NAME, `Не удалось открыть локальную базу данных:\n${err && err.message ? err.message : err}`);
      app.quit();
      return;
    }
    registerIpc();
    setupAppSession();
    app.on('web-contents-created', (_event, contents) => {
      if (contents.getType() === 'webview') hardenGuest(contents);
    });
    createWindow();
    createTray();
    registerHotkeys();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('before-quit', () => {
    try {
      if (db) {
        db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
        db.close();
        db = null;
      }
    } catch {
      // ignore close errors on shutdown
    }
  });
}

process.on('uncaughtException', (err) => {
  console.error('[Focus Deck] uncaught exception:', err);
});

process.on('unhandledRejection', (err) => {
  console.error('[Focus Deck] unhandled rejection:', err);
});
