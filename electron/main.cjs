'use strict';

const { app, BrowserWindow, ipcMain, dialog, shell, Menu, nativeTheme } = require('electron');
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
let currentWorkspaceCode = '';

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
    await shell.openExternal(url);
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
    if (isHttpUrl(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    const current = mainWindow.webContents.getURL();
    if (url === current) return;
    if (devUrl && url.startsWith(devUrl)) return;
    event.preventDefault();
    if (isHttpUrl(url) && url !== current) void shell.openExternal(url);
  });

  mainWindow.webContents.on('will-attach-webview', (event) => event.preventDefault());

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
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

  app.whenReady().then(() => {
    try {
      openDatabase();
    } catch (err) {
      dialog.showErrorBox(APP_NAME, `Не удалось открыть локальную базу данных:\n${err && err.message ? err.message : err}`);
      app.quit();
      return;
    }
    registerIpc();
    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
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
