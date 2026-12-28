'use strict';

const { app, BrowserWindow, ipcMain, dialog, shell, Menu, nativeTheme, Tray, globalShortcut, nativeImage, session } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { DatabaseSync } = require('node:sqlite');
const policy = require('./policy.cjs');

const PUBLIC_WEB_URL = 'https://tamerlan4566-bot.github.io/focus-deck/';
const DEV_URL = process.env.FD_DEV_URL || '';
const APP_NAME = 'Focus Deck';
const APP_PARTITION = 'persist:focus-apps';
const IS_WIN32 = process.platform === 'win32';
const IS_LINUX = process.platform === 'linux';
// Renderer requests are accepted only from the main frame of the main shell window.
const shellContents = new WeakSet();
const isHttpUrl = policy.isHttpUrl;
const isAllowedPairUrl = policy.isAllowedPairUrl;
const safeFileName = policy.safeFileName;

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
let miniWindow = null;
let miniDuration = 1500;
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
    PRAGMA trusted_schema = OFF;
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

/** Reads at most `maxBytes` of a fetch response body; larger pages are rejected instead of buffered. */
async function readBodyLimited(res, maxBytes) {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      try {
        await reader.cancel();
      } catch {
        // ignore cancel errors
      }
      throw new Error('Страница слишком большая для снимка (больше 3 МБ)');
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8').decode(merged);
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

function refreshMiniTimer() {
  if (!miniWindow || miniWindow.isDestroyed() || miniWindow.webContents.isLoading()) return;
  const label = TIMER_LABELS[trayState.mode] || 'Фокус';
  const time = formatTrayTime(trayState.remainingSec);
  const progress = Math.max(0, Math.min(100, 100 * (1 - trayState.remainingSec / Math.max(1, miniDuration))));
  const status = trayState.running ? 'Таймер идёт · ПКМ — действия' : 'Пауза · ПКМ — действия';
  const update = `document.getElementById('mode').textContent=${JSON.stringify(label)};document.getElementById('clock').textContent=${JSON.stringify(time)};document.getElementById('status').textContent=${JSON.stringify(status)};document.getElementById('fill').style.width=${JSON.stringify(progress + '%')};`;
  void miniWindow.webContents.executeJavaScript(update).catch(() => {});
}
function toggleMiniTimer() {
  if (miniWindow && !miniWindow.isDestroyed()) { miniWindow.close(); return false; }
  miniWindow = new BrowserWindow({
    width: 280, height: 170, minWidth: 280, minHeight: 170,
    resizable: false, alwaysOnTop: true, title: 'Focus Deck · Мини-таймер', show: false,
    backgroundColor: '#0b1712',
  });
  miniWindow.setMenu(null);
  miniWindow.loadFile(path.join(__dirname, 'mini-timer.html'));
  miniWindow.once('ready-to-show', () => { if (miniWindow) miniWindow.show(); });
  miniWindow.webContents.on('did-finish-load', refreshMiniTimer);
  miniWindow.webContents.on('context-menu', () => {
    if (!miniWindow || miniWindow.isDestroyed()) return;
    Menu.buildFromTemplate([
      { label: trayState.running ? 'Пауза' : 'Запустить таймер', click: () => sendCommand('timer-toggle') },
      { label: 'Сбросить таймер', click: () => sendCommand('timer-reset') },
      { type: 'separator' },
      { label: 'Показать Focus Deck', click: () => showMainWindow() },
      { label: 'Закрыть мини-таймер', click: () => miniWindow?.close() },
    ]).popup({ window: miniWindow });
  });
  miniWindow.on('closed', () => { miniWindow = null; });
  return true;
}

function applyTrayState(next, force = false) {
  if (next && typeof next === 'object') {
    if (['focus', 'break', 'longBreak'].includes(next.mode) && next.mode !== trayState.mode) { trayState.mode = next.mode; miniDuration = Math.max(1, next.remainingSec || 1); }
    trayState.running = !!next.running;
    if (Number.isFinite(next.remainingSec)) {
      const remaining = Math.max(0, Math.round(next.remainingSec));
      if (remaining > trayState.remainingSec) miniDuration = Math.max(1, remaining);
      trayState.remainingSec = remaining;
    }
    refreshMiniTimer();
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

/** True only for IPC calls coming from the main frame of the app shell window. */
function isTrustedSender(event) {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  const wc = mainWindow.webContents;
  if (!wc || event.sender !== wc) return false;
  try {
    const frame = event.senderFrame;
    return !!frame && frame === wc.mainFrame;
  } catch {
    return false;
  }
}

/** Registers an IPC handler that rejects calls from guests, sub-frames or any other webContents. */
function handleTrusted(channel, handler) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!isTrustedSender(event)) {
      let frameUrl = '';
      try {
        frameUrl = event.senderFrame ? event.senderFrame.url : '';
      } catch {
        // frame may already be gone
      }
      qaLog('ipc-rejected', { channel, frameUrl });
      throw new Error('Запрос отклонён: недоверенный источник');
    }
    return handler(event, ...args);
  });
}

function registerIpc() {
  handleTrusted('fd:app-info', () => ({
    os: `${IS_WIN32 ? 'Windows' : process.platform === 'darwin' ? 'macOS' : 'Linux'} ${process.arch}`,
    osKind: policy.osKind(process.platform),
    version: app.getVersion(),
    dbPath,
    webUrl: PUBLIC_WEB_URL,
  }));

  handleTrusted('fd:load-workspace', () => {
    const record = kvGet('workspace');
    if (!record || typeof record !== 'object' || !record.doc || !record.workspaceCode) return null;
    return record;
  });

  handleTrusted('fd:save-workspace', (_event, record) => {
    if (!record || typeof record !== 'object' || !record.doc || typeof record.workspaceCode !== 'string') {
      throw new Error('Некорректная запись рабочего пространства');
    }
    kvSet('workspace', record);
  });

  handleTrusted('fd:load-runtime', () => {
    const runtime = kvGet('runtime');
    return runtime && typeof runtime === 'object' ? runtime : null;
  });

  handleTrusted('fd:save-runtime', (_event, runtime) => {
    if (!runtime || typeof runtime !== 'object') return;
    kvSet('runtime', runtime);
  });

  handleTrusted('fd:open-external', async (_event, url) => {
    if (!isHttpUrl(url)) throw new Error('Разрешены только http(s)-ссылки');
    await openExternalUrl(url);
  });

  handleTrusted('fd:open-web-pair', async (_event, url) => {
    if (!isAllowedPairUrl(url)) throw new Error('Недопустимый адрес веб-версии');
    await shell.openExternal(url);
  });

  handleTrusted('fd:radar-fetch', async (_event, url) => {
    if (!isHttpUrl(url)) throw new Error('Нужна корректная http(s)-ссылка');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 14000);
    try {
      const res = await fetch(url, {
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'User-Agent': `Mozilla/5.0 (${IS_WIN32 ? 'Windows NT 10.0; Win64; x64' : IS_LINUX ? 'X11; Linux x86_64' : 'Macintosh; Intel Mac OS X 10_15_7'}) AppleWebKit/537.36 (KHTML, like Gecko) FocusDeck/${app.getVersion()} Safari/537.36`,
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
      // The size cap is enforced while streaming too: chunked responses without Content-Length cannot exhaust memory.
      const text = await readBodyLimited(res, 3_000_000);
      return {
        ok: res.ok,
        status: res.status,
        text,
        finalUrl: res.url || url,
      };
    } catch (err) {
      if (err && err.name === 'AbortError') throw new Error('Страница не ответила за 14 секунд');
      throw new Error(err && err.message ? err.message : 'Не удалось загрузить страницу');
    } finally {
      clearTimeout(timer);
    }
  });

  handleTrusted('fd:save-file', async (_event, defaultName, content) => {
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

  handleTrusted('fd:set-workspace-code', (_event, code) => {
    if (typeof code !== 'string') return;
    currentWorkspaceCode = code;
    kvSet('meta.workspaceCode', code);
  });

  handleTrusted('fd:mini-timer', () => toggleMiniTimer());

  handleTrusted('fd:window-fullscreen', (_event, active) => {
    if (typeof active !== 'boolean' || !mainWindow || mainWindow.isDestroyed()) return false;
    mainWindow.setFullScreen(active);
    return mainWindow.isFullScreen();
  });

  handleTrusted('fd:tray-state', (_event, state) => {
    if (!state || typeof state !== 'object') return;
    applyTrayState(state);
  });
}

// -------------------------------------------------------------------- window

function createWindow() {
  nativeTheme.themeSource = 'dark';

  // Windows uses the native controls overlay (drawn over the top 64 px, top-right corner).
  // Linux keeps the standard window frame so every desktop environment draws its own title bar.
  const iconPath = IS_WIN32
    ? path.join(__dirname, '..', 'build-assets', 'icon.ico')
    : path.join(__dirname, '..', 'dist', 'icons', 'icon-512.png');
  const windowOptions = {
    width: 1460,
    height: 940,
    minWidth: 1020,
    minHeight: 700,
    show: false,
    title: APP_NAME,
    backgroundColor: '#060a09',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
      navigateOnDragDrop: false,
      // Connected apps are embedded through a hardened <webview> (see will-attach-webview).
      webviewTag: true,
    },
  };
  if (IS_WIN32) {
    windowOptions.titleBarStyle = 'hidden';
    windowOptions.titleBarOverlay = {
      color: '#080d0c',
      symbolColor: '#b6c7c1',
      height: 64,
    };
  }
  mainWindow = new BrowserWindow(windowOptions);
  const reportFullscreen = () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('fd:fullscreen-changed', mainWindow.isFullScreen());
  };
  mainWindow.on('enter-full-screen', reportFullscreen);
  mainWindow.on('leave-full-screen', reportFullscreen);
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F11' && !input.isAutoRepeat) {
      event.preventDefault();
      mainWindow.setFullScreen(!mainWindow.isFullScreen());
    }
  });
  shellContents.add(mainWindow.webContents);

  Menu.setApplicationMenu(null);

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  const distIndex = path.join(__dirname, '..', 'dist', 'index.html');
  const devUrl = DEV_URL || (!app.isPackaged && !fs.existsSync(distIndex) ? 'http://127.0.0.1:5173' : '');
  const shellUrl = devUrl || pathToFileURL(distIndex).toString();
  const isShellLocation = (url) => {
    if (typeof url !== 'string') return false;
    if (url === shellUrl) return true;
    if (url.startsWith(`${shellUrl}#`) || url.startsWith(`${shellUrl}?`)) return true;
    return !!devUrl && url.startsWith(`${devUrl}/`);
  };
  mainWindow.loadURL(shellUrl);

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    qaLog('window-popup', { url });
    if (isHttpUrl(url)) void openExternalUrl(url).catch(() => {});
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (isShellLocation(url)) return;
    event.preventDefault();
    qaLog('window-navigate-blocked', { url });
    if (isHttpUrl(url)) void openExternalUrl(url).catch(() => {});
  });

  mainWindow.webContents.on('will-redirect', (event, url) => {
    if (isShellLocation(url)) return;
    event.preventDefault();
    qaLog('window-redirect-blocked', { url });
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
  // Sub-frames (iframes inside a guest page) may only use http(s) or inert in-memory schemes.
  contents.on('will-frame-navigate', (details) => {
    if (policy.isAllowedGuestFrameNavigation(details.url, details.isMainFrame)) return;
    qaLog('guest-frame-navigate-blocked', { url: details.url, isMainFrame: !!details.isMainFrame });
    details.preventDefault();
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
  // Hardware (USB / HID / Bluetooth / serial), screen capture and other device-level grants are never given.
  try {
    ses.setDevicePermissionHandler(() => false);
  } catch (err) {
    qaLog('guest-device-policy-error', { message: String((err && err.message) || err) });
  }
  try {
    ses.setDisplayMediaRequestHandler((_request, callback) => callback({}));
  } catch (err) {
    qaLog('guest-display-media-policy-error', { message: String((err && err.message) || err) });
  }
  // Defense in depth at the network layer: only web-style schemes may be requested from a guest.
  // file:// stays with the protocol handler below so the guest gets a readable 403 page instead of a network error.
  ses.webRequest.onBeforeRequest((details, callback) => {
    let parsed = null;
    try {
      parsed = new URL(details.url);
    } catch {
      parsed = null;
    }
    if (!parsed) {
      qaLog('guest-request-blocked', { url: details.url, scheme: 'invalid', source: 'webRequest' });
      callback({ cancel: true });
      return;
    }
    if (parsed.protocol === 'file:' || policy.isAllowedGuestRequest(details.url)) {
      callback({});
      return;
    }
    qaLog('guest-request-blocked', { url: details.url, scheme: parsed.protocol.replace(':', ''), source: 'webRequest' });
    callback({ cancel: true });
  });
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

/** The app shell (local file or dev server) gets no device access, no screen capture and only clipboard writes. */
function setupShellSession() {
  const ses = session.defaultSession;
  const allowed = new Set(['clipboard-sanitized-write']);
  ses.setPermissionRequestHandler((_wc, permission, callback) => {
    const ok = allowed.has(permission);
    qaLog('shell-permission-request', { permission, allowed: ok });
    callback(ok);
  });
  ses.setPermissionCheckHandler((_wc, permission) => allowed.has(permission));
  try {
    ses.setDevicePermissionHandler(() => false);
  } catch (err) {
    qaLog('shell-device-policy-error', { message: String((err && err.message) || err) });
  }
  try {
    ses.setDisplayMediaRequestHandler((_request, callback) => callback({}));
  } catch (err) {
    qaLog('shell-display-media-policy-error', { message: String((err && err.message) || err) });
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
    setupShellSession();
    setupAppSession();
    app.on('web-contents-created', (_event, contents) => {
      if (contents.getType() === 'webview') {
        hardenGuest(contents);
        return;
      }
      // Only the main shell window may host <webview> tags; every other webContents is denied.
      contents.on('will-attach-webview', (event, _webPreferences, params) => {
        if (shellContents.has(contents)) return;
        qaLog('webview-blocked', { src: String((params && params.src) || ''), source: 'untrusted-contents' });
        event.preventDefault();
      });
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
