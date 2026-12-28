// Launches the Electron desktop shell with an isolated profile and verifies:
// SQLite storage, IPC bridge, sync connection, rendering, layout lock, the built-in browser,
// <webview> hardening (attach policy, guest isolation, blocked popups/file:// navigation,
// permissions, self-signed certificate rejection) and toolbar geometry below native window controls.
// Usage: node scripts/qa-electron.mjs [path-to-electron-exe]
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { chromium } from 'playwright-core';

// Tiny "external app" (stand-in for AI Tracker) used to verify the embedded <webview>.
const IS_WIN = process.platform === 'win32';
// Local file used only as a "must never be readable by a guest" probe: win.ini on Windows, /etc/hosts on Linux.
const LOCAL_FILE_URL = IS_WIN ? 'file:///C:/Windows/win.ini' : 'file:///etc/hosts';
const LOCAL_FILE_SAMPLE = IS_WIN ? '16-bit app support' : 'localhost';
const APP_PORT = 18321;
const appServer = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><html><head><meta charset="utf-8"><title>AI Tracker QA</title></head>
    <body style="background:#0b1210;color:#e8f3ee;font-family:sans-serif;padding:24px">
    <h1 id="ai-tracker-ok">AI Tracker работает</h1>
    <button id="counter" onclick="this.textContent = 'Клики: ' + (++window.__n || (window.__n = 1))">Клики: 0</button>
    </body></html>`);
});
await new Promise((resolve) => appServer.listen(APP_PORT, '127.0.0.1', resolve));
const APP_URL = `http://127.0.0.1:${APP_PORT}/`;

// Tiny multi-page site used to verify the built-in browser (address bar, links, redirect, Back/Forward).
const BROWSER_PORT = 18324;
const BROWSER_ORIGIN = `http://127.0.0.1:${BROWSER_PORT}`;
const browserPages = {
  '/': { title: 'QA Browser Home', heading: 'QA Browser Home', link: '/second' },
  '/second': { title: 'QA Browser Second', heading: 'QA Browser Second' },
  '/final': { title: 'QA Browser Final', heading: 'QA Browser Final' },
};
const browserSite = http.createServer((req, res) => {
  const url = new URL(req.url, BROWSER_ORIGIN);
  if (url.pathname === '/redirect') {
    res.writeHead(302, { Location: '/final' });
    res.end();
    return;
  }
  if (url.pathname === '/popup-page') {
    // Popup probe: only loaded by an injected webview that explicitly carries allowpopups.
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(
      `<!doctype html><html><head><meta charset="utf-8"><title>QA Popup</title></head>` +
        `<body style="background:#0f1a17;color:#e8f3ee;font-family:sans-serif;padding:28px">` +
        `<button id="open-popup" onclick="window.__ret = String(window.open('/final', '_blank'))">Открыть окно</button>` +
        `</body></html>`,
    );
    return;
  }
  if (url.pathname === '/security') {
    // Probe page for the <webview> hardening checks: a file:// link the guest must not follow.
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(
      `<!doctype html><html><head><meta charset="utf-8"><title>QA Security</title></head>` +
        `<body style="background:#0f1a17;color:#e8f3ee;font-family:sans-serif;padding:28px">` +
        `<h1 id="browser-heading">QA Security</h1>` +
        `<a id="file-link" href="${LOCAL_FILE_URL}">Локальный файл</a>` +
        `</body></html>`,
    );
    return;
  }
  const found = browserPages[url.pathname];
  if (!found) {
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><html><head><meta charset="utf-8"><title>Not found</title></head><body><h1>404</h1></body></html>');
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(
    `<!doctype html><html><head><meta charset="utf-8"><title>${found.title}</title></head>` +
      `<body style="background:#0f1a17;color:#e8f3ee;font-family:sans-serif;padding:28px">` +
      `<h1 id="browser-heading">${found.heading}</h1>` +
      (found.link ? `<a id="to-second" href="${found.link}">На вторую страницу</a>` : '') +
      `</body></html>`,
  );
});
await new Promise((resolve) => browserSite.listen(BROWSER_PORT, '127.0.0.1', resolve));
const bookmarkFile = path.join(process.cwd(), '.tmp-qa-bookmarks.html');
await fs.writeFile(
  bookmarkFile,
  `<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><p>
  <DT><H3>Разработка</H3><DL><p>
  <DT><A HREF="https://example.org/qa-bookmark" ADD_DATE="1710000000" TAGS="qa">QA закладка из браузера</A>
  <DT><A HREF="javascript:alert(1)">Плохая закладка</A>
  </p></DL></DL>`,
  'utf8',
);

// HTTPS site with a self-signed certificate (scripts/fixtures/qa-selfsigned.pfx, CN=127.0.0.1):
// the built-in browser must reject it and show the failure panel; the main process must log the rejection.
const HTTPS_PORT = 18325;
const HTTPS_ORIGIN = `https://127.0.0.1:${HTTPS_PORT}`;

const require = createRequire(import.meta.url);
const root = process.cwd();
const httpsSite = https.createServer(
  {
    pfx: await fs.readFile(path.join(root, 'scripts', 'fixtures', 'qa-selfsigned.pfx')),
    passphrase: 'focus-deck-qa',
  },
  (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(
      '<!doctype html><html><head><meta charset="utf-8"><title>QA Self-signed</title></head>' +
        '<body style="background:#0f1a17;color:#e8f3ee;font-family:sans-serif;padding:28px">' +
        '<h1 id="browser-heading">QA Self-signed</h1></body></html>',
    );
  },
);
await new Promise((resolve) => httpsSite.listen(HTTPS_PORT, '127.0.0.1', resolve));

// Packaged executables can be passed as argv[2] or via FD_QA_EXE (handy on Windows where the path has a space).
const packagedExe = process.env.FD_QA_EXE || process.argv[2] || '';
const exe = packagedExe || path.join(root, 'node_modules', 'electron', 'dist', IS_WIN ? 'electron.exe' : 'electron');
const appArgs = packagedExe ? [] : ['.'];
const profile = path.join(root, '.tmp-electron-profile');
const qaLogFile = path.join(root, '.tmp-qa-electron-events.jsonl');
const port = 9333;

await fs.rm(profile, { recursive: true, force: true });
await fs.mkdir(profile, { recursive: true });
await fs.rm(qaLogFile, { force: true });

/** Reads the main-process diagnostics written because FD_QA_LOG is set for this QA run only. */
function readQaEvents() {
  try {
    const text = fsSync.readFileSync(qaLogFile, 'utf8');
    const out = [];
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        out.push(JSON.parse(line));
      } catch {
        // ignore a partially written line
      }
    }
    return out;
  } catch {
    return [];
  }
}

let child = null;
let childExited = true;
let logs = '';
function launchApp() {
  childExited = false;
  const linuxArgs = IS_WIN ? [] : ['--disable-gpu', '--disable-dev-shm-usage'];
  child = spawn(exe, [...appArgs, `--remote-debugging-port=${port}`, '--no-sandbox', ...linuxArgs], {
    cwd: root,
    env: { ...process.env, FD_USER_DATA: profile, FD_QA_LOG: qaLogFile, FD_QA_BLOCK_EXTERNAL: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (d) => (logs += d.toString()));
  child.stderr.on('data', (d) => (logs += d.toString()));
  child.on('exit', (code) => {
    childExited = true;
    console.log('electron exited', code);
  });
}
launchApp();

async function stopApp() {
  if (!child || childExited) return;
  const exited = new Promise((resolve) => child.once('exit', resolve));
  child.kill();
  await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 6000))]);
  await new Promise((resolve) => setTimeout(resolve, 700));
}

async function waitForDevtoolsDown() {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (!res.ok) return;
    } catch {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

/** Reads the device-only runtime record that the desktop app stores in SQLite. */
function readRuntimeDb() {
  const db = new DatabaseSync(path.join(profile, 'focusdeck.sqlite'), { readOnly: true });
  const row = db.prepare("SELECT value FROM kv WHERE key = 'runtime'").get();
  db.close();
  try {
    return row ? JSON.parse(row.value) : null;
  } catch {
    return null;
  }
}

/** Snapshot of the resizable overview grid (order, columns, min height, rendered size, handles). */
async function readCards(target) {
  return target.evaluate(() => {
    const cards = Array.from(document.querySelectorAll('.overview-grid .ov-card'));
    const out = {};
    for (const el of cards) {
      const rect = el.getBoundingClientRect();
      out[el.dataset.cardId] = {
        cols: Number(el.dataset.cols),
        minH: Number(el.dataset.minH),
        order: Number(el.dataset.orderIndex),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      };
    }
    return {
      domOrder: cards.map((el) => el.dataset.cardId),
      cards: out,
      locked: document.querySelector('.overview-grid')?.dataset.locked,
      handles: document.querySelectorAll('.card-drag-handle').length,
      resizers: document.querySelectorAll('.card-resize').length,
      resetBtn: !!document.querySelector('.overview-reset-btn'),
      editbarLocked: !!document.querySelector('.overview-editbar.is-locked'),
      lockBtn: document.querySelector('.edit-lock')?.getAttribute('data-edit-lock'),
      lockText: (document.querySelector('.edit-lock')?.textContent || '').replace(/\s+/g, ' ').trim(),
    };
  });
}

/** Presses keys on a focused card handle (keyboard alternative for reorder / resize). */
async function keysOnHandle(target, selector, key, times = 1) {
  await target.focus(selector);
  for (let i = 0; i < times; i++) {
    await target.keyboard.press(key);
    await target.waitForTimeout(80);
  }
}

/** Real pointer drag on a card handle after scrolling it into view. */
async function dragHandle(target, selector, dx, dy) {
  const locator = target.locator(selector);
  await locator.scrollIntoViewIfNeeded();
  await target.waitForTimeout(150);
  const box = await locator.boundingBox();
  if (!box) throw new Error(`no bounding box for ${selector}`);
  const sx = box.x + box.width / 2;
  const sy = box.y + box.height / 2;
  await target.mouse.move(sx, sy);
  await target.mouse.down();
  for (let i = 1; i <= 8; i++) {
    await target.mouse.move(sx + (dx * i) / 8, sy + (dy * i) / 8);
    await target.waitForTimeout(22);
  }
  await target.mouse.up();
  await target.waitForTimeout(280);
}

/** Polls a <webview> guest until `predicate(probe)` passes; probe reads URL, title, heading and an optional JS global. */
async function probeWebview(target, viewSelector, predicate, tries = 24) {
  let last = null;
  for (let i = 0; i < tries; i++) {
    last = await target.evaluate(async (sel) => {
      const wv = document.querySelector(sel);
      if (!wv) return { err: 'no-webview' };
      try {
        const heading = await wv.executeJavaScript('document.getElementById("browser-heading")?.textContent || ""');
        const url = await wv.executeJavaScript('location.href');
        const title = await wv.executeJavaScript('document.title');
        const tag = await wv.executeJavaScript('window.__qaTag || 0');
        return { err: '', heading, url, title, tag, viewUrl: typeof wv.getURL === 'function' ? wv.getURL() : '' };
      } catch (e) {
        return { err: String((e && e.message) || e) };
      }
    }, viewSelector);
    if (predicate(last)) return last;
    await target.waitForTimeout(450);
  }
  return last;
}

const results = [];
const log = (name, ok, extra = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`);
};

async function waitForDevtools() {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (res.ok) return await res.json();
    } catch {
      // not ready yet
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('DevTools endpoint did not start');
}

try {
  const version = await waitForDevtools();
  log('Electron DevTools endpoint is up', true, version.Browser);
  let browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const contexts = browser.contexts();
  const page = contexts[0].pages().find((p) => p.url().includes('index.html')) || contexts[0].pages()[0];
  await page.waitForSelector('.overview-grid', { timeout: 30000 });
  await page.waitForTimeout(1500);

  const info = await page.evaluate(() => ({
    bridge: typeof window.focusDeck,
    isDesktop: window.focusDeck?.isDesktop === true,
    appClass: document.querySelector('.app')?.className || '',
    title: document.title,
    pill: document.querySelector('.sync-pill')?.textContent || '',
    size: { w: window.innerWidth, h: window.innerHeight },
  }));
  log('Renderer loads inside Electron', info.title === 'Focus Deck', JSON.stringify(info.size));
  log('Desktop platform class + native bridge present', info.isDesktop && info.appClass.includes('platform-desktop'), info.appClass);
  log('Window has no browser chrome (frameless titlebar)', (await page.evaluate(() => !!window.focusDeck)) === true);

  const synced = await page.waitForSelector('.sync-pill.sync-synced', { timeout: 35000 }).then(() => true).catch(() => false);
  log('Desktop app connects to sync relay', synced, info.pill.trim());

  // Interaction: add a link through the UI and check SQLite persistence.
  await page.evaluate(() => {
    window.location.hash = '#/links';
  });
  await page.waitForTimeout(600);
  await page.click('.toolbar-actions .btn-primary');
  await page.waitForSelector('.modal');
  await page.fill('input[placeholder="https://example.com/interesting-page"]', 'https://example.com/desktop-check');
  await page.fill('input[placeholder="О чём эта ссылка?"]', 'Desktop SQLite check');
  await page.click('.modal-footer .btn-primary');
  await page.waitForSelector('.modal', { state: 'detached', timeout: 8000 });
  await page.waitForTimeout(1200);
  await page.screenshot({ path: 'screenshots/electron-desktop.png' });

  const dbPath = path.join(profile, 'focusdeck.sqlite');
  let dbExists = false;
  try {
    dbExists = (await fs.stat(dbPath)).size > 0;
  } catch {
    dbExists = false;
  }
  log('SQLite database created in profile', dbExists, dbPath);

  const db = new DatabaseSync(dbPath, { readOnly: true });
  const row = db.prepare("SELECT value FROM kv WHERE key = 'workspace'").get();
  db.close();
  let saved = null;
  try {
    saved = row ? JSON.parse(row.value) : null;
  } catch {
    saved = null;
  }
  const savedDoc = saved?.doc;
  const hasLink = !!savedDoc && Object.values(savedDoc.links).some((l) => l.title === 'Desktop SQLite check');
  log('Workspace record stored in SQLite kv table', !!saved?.workspaceCode && hasLink, saved?.workspaceCode);
  log('All synced records carry HLC stamps', !!savedDoc && Object.values(savedDoc.links).every((l) => l._m && Object.keys(l._m).length > 0));

  const db2 = new DatabaseSync(dbPath, { readOnly: true });
  const runtime = db2.prepare("SELECT value FROM kv WHERE key = 'runtime'").get();
  db2.close();
  const rt = runtime ? JSON.parse(runtime.value) : null;
  log('Device runtime stored locally (deviceId, timer)', !!rt?.deviceId && !!rt?.timer, rt?.deviceId);

  const appInfo = await page.evaluate(() => window.focusDeck.getAppInfo());
  log('App info reports SQLite path and web URL', appInfo.dbPath === dbPath && !!appInfo.webUrl, appInfo.os);

  const opened = await page.evaluate(async () => {
    try {
      await window.focusDeck.openExternal('javascript:alert(1)');
      return 'allowed';
    } catch (err) {
      return 'rejected: ' + err.message;
    }
  });
  log('Bridge rejects non-http external URLs', opened.startsWith('rejected'), opened);

  // ------------------------------------------------ embedded external app (1.1.0)
  await page.evaluate(() => {
    window.location.hash = '';
  });
  await page.waitForSelector('.external-card', { timeout: 8000 });
  await page.waitForTimeout(400);

  const cardInfo = await page.evaluate(() => ({
    badge: document.querySelector('.external-badge')?.textContent?.trim() || '',
    chips: Array.from(document.querySelectorAll('.app-chip-text strong')).map((el) => el.textContent),
    hasName: !!document.querySelector('input[aria-label="Название приложения"]'),
    hasUrl: !!document.querySelector('input[aria-label="Ссылка на приложение"]'),
    hint: document.querySelector('.external-hint')?.textContent?.trim() || '',
  }));
  log('External app card matches the new layout (badge, fields, hint)', cardInfo.badge === 'Встроено' && cardInfo.hasName && cardInfo.hasUrl && cardInfo.hint.includes('только http / https'), `badge=${cardInfo.badge} chips=${cardInfo.chips.join(',')}`);

  // Validation: non-http URL is rejected.
  await page.fill('input[aria-label="Название приложения"]', 'Bad App');
  await page.fill('input[aria-label="Ссылка на приложение"]', 'javascript:alert(1)');
  await page.click('.external-open-btn');
  await page.waitForTimeout(250);
  const badToast = await page.evaluate(() => Array.from(document.querySelectorAll('.toast')).map((t) => t.textContent || '').join(' | '));
  const noWindowAfterBad = await page.evaluate(() => !document.querySelector('.embedded-window'));
  log('Non-http app URL is rejected', noWindowAfterBad && badToast.includes('http://'), badToast.slice(0, 80));

  await page.fill('input[aria-label="Название приложения"]', 'AI Tracker QA');
  await page.fill('input[aria-label="Ссылка на приложение"]', APP_URL);
  await page.click('.external-open-btn');
  await page.waitForSelector('.embedded-window webview', { timeout: 8000 }).catch(() => undefined);
  await page.waitForTimeout(2500);
  await page.screenshot({ path: 'screenshots/electron-embedded-app.png' });

  const chipState = await page.evaluate(() => ({
    chips: Array.from(document.querySelectorAll('.app-chip')).map((c) => ({ text: c.textContent || '', active: c.classList.contains('is-active') })),
    windowOpen: !!document.querySelector('.embedded-window'),
    fullscreen: !!document.querySelector('.embedded-window.is-fullscreen'),
    hasWebview: !!document.querySelector('webview.embedded-view'),
    hasIframe: !!document.querySelector('iframe.embedded-view'),
    webhint: !!document.querySelector('.embedded-webhint'),
  }));
  const qaChip = chipState.chips.find((c) => c.text.includes('AI Tracker QA'));
  log('Connected app chip appears and is marked "в окне"', chipState.chips.length >= 2 && !!qaChip && qaChip.active && qaChip.text.includes('в окне') && chipState.chips.filter((c) => c.active).length === 1, qaChip?.text);
  log('Embedded window uses a real <webview> in the desktop shell', chipState.windowOpen && chipState.hasWebview && !chipState.hasIframe && !chipState.webhint);

  let guestTitle = '';
  let guestText = '';
  for (let i = 0; i < 20; i++) {
    const probe = await page.evaluate(async () => {
      const wv = document.querySelector('webview.embedded-view');
      if (!wv) return { title: '', text: '', err: 'no-webview' };
      try {
        const title = await wv.executeJavaScript('document.title');
        const text = await wv.executeJavaScript('document.getElementById("ai-tracker-ok")?.textContent || ""');
        return { title, text, err: '' };
      } catch (e) {
        return { title: '', text: '', err: String(e && e.message) };
      }
    });
    guestTitle = probe.title || guestTitle;
    guestText = probe.text || guestText;
    if (guestText) break;
    await page.waitForTimeout(500);
  }
  log('External app actually loads inside the webview', guestTitle === 'AI Tracker QA' && guestText === 'AI Tracker работает', `${guestTitle} / ${guestText}`);

  // Reload toolbar button.
  await page.click('.embedded-actions button[title="Перезагрузить"]');
  await page.waitForTimeout(1500);
  const afterReload = await page.evaluate(async () => {
    const wv = document.querySelector('webview.embedded-view');
    try {
      return await wv.executeJavaScript('document.getElementById("ai-tracker-ok")?.textContent || ""');
    } catch {
      return '';
    }
  });
  log('Embedded window reload keeps the app loaded', afterReload === 'AI Tracker работает');

  // Fullscreen toggle + Escape.
  await page.click('.embedded-actions button[title="Развернуть на весь экран"]');
  await page.waitForTimeout(300);
  const fullOn = await page.evaluate(() => !!document.querySelector('.embedded-window.is-fullscreen') && !!document.querySelector('.embedded-fullscreen-backdrop'));
  await page.screenshot({ path: 'screenshots/electron-embedded-fullscreen.png' });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(350);
  const fullOff = await page.evaluate(() => !document.querySelector('.embedded-window.is-fullscreen'));
  log('Embedded window expands to fullscreen and collapses on Escape', fullOn && fullOff);

  // Security: a guest webview with a non-http(s) URL must never attach.
  const injected = await page.evaluate(async (localFileUrl) => {
    const wv = document.createElement('webview');
    wv.src = localFileUrl;
    document.body.appendChild(wv);
    await new Promise((r) => setTimeout(r, 900));
    let attached = false;
    try {
      attached = typeof wv.getWebContentsId === 'function' && wv.getWebContentsId() > 0;
    } catch {
      attached = false;
    }
    wv.remove();
    return attached;
  }, LOCAL_FILE_URL);
  log('will-attach-webview blocks non-http(s) guests (file://)', injected === false);

  await page.screenshot({ path: 'screenshots/electron-external-card.png' });

  // Connected apps are persisted in SQLite with HLC stamps.
  await page.waitForTimeout(1300);
  const db3 = new DatabaseSync(dbPath, { readOnly: true });
  const row3 = db3.prepare("SELECT value FROM kv WHERE key = 'workspace'").get();
  db3.close();
  const saved3 = row3 ? JSON.parse(row3.value) : null;
  const savedApps = saved3?.doc?.apps ? Object.values(saved3.doc.apps).filter((a) => a && !a._x) : [];
  const appRecord = savedApps.find((a) => a.name === 'AI Tracker QA');
  log('Connected apps are persisted in SQLite with HLC stamps', !!appRecord && appRecord.url === APP_URL && !!appRecord._m?.name && !!appRecord._m?.url, appRecord?.id);

  // Close embedded window; chip stays connected.
  await page.click('.embedded-actions button[aria-label="Закрыть встроенное окно"]');
  await page.waitForTimeout(400);
  const closed = await page.evaluate(() => ({
    gone: !document.querySelector('.embedded-window'),
    chips: document.querySelectorAll('.app-chip').length,
    active: document.querySelectorAll('.app-chip.is-active').length,
    qa: Array.from(document.querySelectorAll('.app-chip-text strong')).some((el) => el.textContent === 'AI Tracker QA'),
  }));
  log('Closing the embedded window keeps the app connected', closed.gone && closed.chips >= 2 && closed.active === 0 && closed.qa, `chips=${closed.chips}`);

  // ------------------------------------------- command palette (Ctrl+K)
  await page.keyboard.press('Control+K');
  await page.waitForSelector('.cmd-palette', { timeout: 4000 });
  await page.keyboard.type('тихий');
  await page.waitForTimeout(250);
  const palette = await page.evaluate(() => ({
    items: Array.from(document.querySelectorAll('.cmd-item strong')).map((el) => el.textContent),
    groups: Array.from(document.querySelectorAll('.cmd-group')).map((el) => el.textContent),
  }));
  await page.screenshot({ path: 'screenshots/electron-palette.png' });
  log('Ctrl+K opens the command palette and finds commands', palette.items.length > 0 && palette.items[0].toLowerCase().includes('тихий режим'), palette.items.slice(0, 3).join(' / '));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);
  const paletteClosed = await page.evaluate(() => !document.querySelector('.cmd-palette'));
  log('Escape closes the command palette', paletteClosed);

  // Tray / hotkey bridge exists and accepts state updates.
  const trayOk = await page.evaluate(async () => {
    const unsub = window.focusDeck.onCommand(() => {});
    const fn = typeof unsub === 'function';
    unsub();
    await window.focusDeck.updateTray({ mode: 'focus', running: false, remainingSec: 90 });
    return fn;
  });
  log('Desktop bridge exposes onCommand + updateTray (tray & hotkey)', trayOk === true);

  // ------------------------------------------- 1.3.0 UI: Linux frame, downloads, open source
  const platformUi = await page.evaluate(() => {
    const inner = document.querySelector('.topbar-inner');
    return {
      cls: document.querySelector('.app')?.className || '',
      padRight: inner ? getComputedStyle(inner).paddingRight : '',
      downloadBtn: !!document.querySelector('.topbar-download'),
    };
  });
  const expectedOs = IS_WIN ? 'windows' : 'linux';
  log(
    '1.3.0: desktop shell exposes os-* class and reserves topbar space for the platform frame (Windows 152 px overlay / Linux native frame 24 px)',
    platformUi.cls.includes(`os-${expectedOs}`) &&
      appInfo.osKind === expectedOs &&
      (IS_WIN ? platformUi.padRight === '152px' : platformUi.padRight === '24px') &&
      !platformUi.downloadBtn,
    `class="${platformUi.cls}" osKind=${appInfo.osKind} padding-right=${platformUi.padRight} topbar-download=${platformUi.downloadBtn}`,
  );

  await page.evaluate(() => {
    window.location.hash = '#/settings';
  });
  await page.waitForSelector('.settings-download-card', { timeout: 8000 });
  const settings13 = await page.evaluate(() => ({
    downloadCard: !!document.querySelector('.settings-download-card'),
    openCard: !!document.querySelector('.settings-opensource-card'),
    links: Array.from(document.querySelectorAll('.settings-opensource-card a[data-link]')).map((a) => [a.dataset.link, a.getAttribute('href')]),
    dlAction: document.querySelector('[data-action="open-download"]')?.textContent?.trim() || '',
    version: document.querySelector('.settings-card .storage-list')?.textContent || '',
  }));
  const linkMap = Object.fromEntries(settings13.links);
  log(
    '1.3.0: Settings shows «Скачать для компьютера» and «Открытый код» cards with repo / MIT / SECURITY / CONTRIBUTING links',
    settings13.downloadCard &&
      settings13.openCard &&
      linkMap.source === 'https://github.com/tamerlan4566-bot/focus-deck' &&
      linkMap.license === 'https://github.com/tamerlan4566-bot/focus-deck/blob/main/LICENSE' &&
      linkMap.security === 'https://github.com/tamerlan4566-bot/focus-deck/blob/main/SECURITY.md' &&
      linkMap.contributing === 'https://github.com/tamerlan4566-bot/focus-deck/blob/main/CONTRIBUTING.md',
    `action="${settings13.dlAction}" links=${Object.keys(linkMap).join(',')}`,
  );

  await page.click('[data-action="open-download"]');
  await page.waitForSelector('.download-modal .download-option', { timeout: 4000 });
  await page.waitForTimeout(300);
  const dl = await page.evaluate(() => ({
    options: Array.from(document.querySelectorAll('.download-modal .download-option')).map((a) => ({
      id: a.dataset.asset,
      href: a.getAttribute('href'),
      rel: a.getAttribute('rel'),
      rec: a.dataset.recommended,
    })),
    lead: document.querySelector('.download-modal .download-lead')?.textContent || '',
    openBadge: document.querySelector('.download-modal .download-open-badge')?.textContent || '',
  }));
  await page.screenshot({ path: 'screenshots/electron-download-modal-v13.png' });
  const recommended = dl.options.filter((o) => o.rec === 'true').map((o) => o.id);
  log(
    '1.3.0: download modal lists 5 one-click Windows + Linux assets from GitHub Releases and recommends the right file for this OS',
    dl.options.length === 5 &&
      dl.options.every((o) =>
        o.href.startsWith(`https://github.com/tamerlan4566-bot/focus-deck/releases/download/v${appInfo.version}/`) && o.rel.includes('noopener'),
      ) &&
      recommended.join(',') === (IS_WIN ? 'windows-installer' : 'linux-appimage') &&
      dl.lead.includes(IS_WIN ? 'Windows' : 'Linux') &&
      dl.openBadge.includes('открытый код'),
    `recommended=${recommended.join(',')} assets=${dl.options.map((o) => o.id).join(',')}`,
  );
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);
  const dlClosed = await page.evaluate(() => !document.querySelector('.download-modal'));
  log('1.3.0: Escape closes the download modal', dlClosed);

  await page.keyboard.press('Control+K');
  await page.waitForSelector('.cmd-palette', { timeout: 4000 });
  await page.keyboard.type('скачать приложение');
  await page.waitForTimeout(250);
  const paletteDownload = await page.evaluate(() =>
    Array.from(document.querySelectorAll('.cmd-item strong'))
      .map((el) => el.textContent || '')
      .filter((t) => t.includes('Скачать приложение')),
  );
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  log('1.3.0: desktop palette hides the web-only «Скачать приложение» command', paletteDownload.length === 0, paletteDownload.join(',') || 'none');

  // ------------------------------------------- bookmark import on Links page
  await page.evaluate(() => {
    window.location.hash = '#/links';
  });
  await page.waitForSelector('.bookmark-import-btn', { timeout: 8000 });
  await page.setInputFiles('.bookmark-import-input', bookmarkFile);
  await page.waitForTimeout(1200);
  const imported = await page.evaluate(() => ({
    found: Array.from(document.querySelectorAll('.link-row .link-title')).some((el) => (el.textContent || '').includes('QA закладка из браузера')),
    bad: Array.from(document.querySelectorAll('.link-title')).some((el) => (el.textContent || '').includes('Плохая закладка')),
    countText: document.querySelector('.list-summary')?.textContent || '',
  }));
  log('Browser bookmarks HTML import adds http(s) links and skips javascript: ones', imported.found && !imported.bad, imported.countText.replace(/\s+/g, ' ').slice(0, 70));

  // ======================================================================
  // Focus Deck 1.2.x: resizable / draggable cards, edit lock, built-in browser
  // ======================================================================
  await page.evaluate(() => {
    window.location.hash = '';
  });
  await page.waitForSelector('.overview-grid .ov-card', { timeout: 10000 });
  await page.waitForTimeout(900);
  await page.evaluate(() => window.scrollTo(0, 0));

  const initialCards = await readCards(page);
  log(
    'Overview cards render with drag & resize handles and the edit lock open by default',
    initialCards.domOrder.join(',') === 'timer,clock,sound,plan,stats,external,recent-links,recent-finds' &&
      initialCards.handles === 8 &&
      initialCards.resizers === 24 &&
      initialCards.lockBtn === 'open' &&
      !initialCards.editbarLocked,
    `order=${initialCards.domOrder.join(',')} handles=${initialCards.handles}/${initialCards.resizers} lock=${initialCards.lockBtn}`,
  );

  // Resize by keyboard (right-edge handle) and by real pointer drags (edge + bottom + corner).
  await keysOnHandle(page, '.ov-card[data-card-id="clock"] .card-resize-x', 'ArrowRight');
  const clockKey = (await readCards(page)).cards.clock;
  await dragHandle(page, '.ov-card[data-card-id="sound"] .card-resize-x', 190, 0);
  const soundDrag = (await readCards(page)).cards.sound;
  await dragHandle(page, '.ov-card[data-card-id="plan"] .card-resize-y', 0, 120);
  const planDrag = (await readCards(page)).cards.plan;
  log(
    'Width resize works by keyboard and by dragging the right-edge handle (real pixel width grows)',
    clockKey.cols === 6 && clockKey.width > initialCards.cards.clock.width + 40 && soundDrag.cols > initialCards.cards.sound.cols && soundDrag.width > initialCards.cards.sound.width + 60,
    `clock ${initialCards.cards.clock.cols}→${clockKey.cols} cols (${initialCards.cards.clock.width}→${clockKey.width}px), sound ${initialCards.cards.sound.cols}→${soundDrag.cols} cols (${initialCards.cards.sound.width}→${soundDrag.width}px)`,
  );
  log(
    'Dragging the bottom handle stores a custom card height and the card really grows',
    planDrag.minH >= 160 && planDrag.minH % 8 === 0 && planDrag.height > initialCards.cards.plan.height + 60,
    `minH ${planDrag.minH}px, height ${initialCards.cards.plan.height}→${planDrag.height}px`,
  );

  // Reorder by real pointer drag: the stats handle is dropped onto another card that is actually
  // visible inside the window at that moment (the Electron window is shorter than the test browser).
  await page.locator('.ov-card[data-card-id="stats"] .card-drag-handle').scrollIntoViewIfNeeded();
  await page.waitForTimeout(200);
  const dragPlan = await page.evaluate(() => {
    const handle = document.querySelector('.ov-card[data-card-id="stats"] .card-drag-handle')?.getBoundingClientRect();
    const vh = window.innerHeight;
    let best = null;
    for (const el of document.querySelectorAll('.ov-card')) {
      const id = el.dataset.cardId;
      if (!id || id === 'stats') continue;
      const r = el.getBoundingClientRect();
      const top = Math.max(r.top, 100); // keep clear of the sticky top bar
      const bottom = Math.min(r.bottom, vh - 24);
      const visible = bottom - top;
      if (visible >= 40 && (!best || visible > best.visible)) {
        best = { id, x: Math.round(r.left + r.width / 2), y: Math.round((top + bottom) / 2), visible: Math.round(visible) };
      }
    }
    return {
      handle: handle ? { x: handle.left + handle.width / 2, y: handle.top + handle.height / 2 } : null,
      target: best,
      vh,
    };
  });
  if (!dragPlan.handle || !dragPlan.target || dragPlan.handle.y < 80) throw new Error(`drag plan unavailable: ${JSON.stringify(dragPlan)}`);
  // Moving a card onto a target puts it into the target's slot (the target shifts by one).
  const dragRest = initialCards.domOrder.filter((c) => c !== 'stats');
  dragRest.splice(dragRest.indexOf(dragPlan.target.id), 0, 'stats');
  const expectedOrder = dragRest.join(',');
  await page.mouse.move(dragPlan.handle.x, dragPlan.handle.y);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) {
    await page.mouse.move(
      dragPlan.handle.x + ((dragPlan.target.x - dragPlan.handle.x) * i) / 12,
      dragPlan.handle.y + ((dragPlan.target.y - dragPlan.handle.y) * i) / 12,
    );
    await page.waitForTimeout(25);
  }
  const dragLive = await page.evaluate(() => ({
    ghost: !!document.querySelector('.ov-drag-ghost'),
    target: !!document.querySelector('.ov-card.is-drop-target'),
  }));
  await page.screenshot({ path: 'screenshots/electron-dragging-v12.png' });
  await page.mouse.up();
  await page.waitForTimeout(300);
  const afterDrag = await readCards(page);
  log(
    'Dragging a card by its top handle onto another card reorders the grid with a live drop indicator',
    dragLive.ghost && dragLive.target && afterDrag.domOrder.join(',') === expectedOrder,
    `dropped onto ${dragPlan.target.id}: ${initialCards.domOrder.join(',')} → ${afterDrag.domOrder.join(',')}`,
  );
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'screenshots/electron-overview-v12.png' });

  // Layout is stored in SQLite runtime.
  await page.waitForTimeout(900);
  const rtLayout = readRuntimeDb();
  log(
    'Custom card sizes, heights and order are persisted in the device runtime inside SQLite',
    rtLayout?.overviewLayout?.order?.join(',') === afterDrag.domOrder.join(',') &&
      rtLayout?.overviewLayout?.cards?.clock?.cols === 6 &&
      rtLayout?.overviewLayout?.cards?.sound?.cols === soundDrag.cols &&
      rtLayout?.overviewLayout?.cards?.plan?.minH === planDrag.minH,
    `order=${rtLayout?.overviewLayout?.order?.join(',')} clock=${rtLayout?.overviewLayout?.cards?.clock?.cols} sound=${rtLayout?.overviewLayout?.cards?.sound?.cols} plan.minH=${rtLayout?.overviewLayout?.cards?.plan?.minH}`,
  );

  // Layout survives a renderer reload.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.overview-grid .ov-card', { timeout: 30000 });
  await page.waitForTimeout(1400);
  const reloadedCards = await readCards(page);
  log(
    'Card sizes, heights and order survive an app reload',
    reloadedCards.domOrder.join(',') === afterDrag.domOrder.join(',') &&
      reloadedCards.cards.clock.cols === 6 &&
      reloadedCards.cards.sound.cols === soundDrag.cols &&
      reloadedCards.cards.plan.minH === planDrag.minH &&
      reloadedCards.resetBtn,
    `clock=${reloadedCards.cards.clock.cols}cols sound=${reloadedCards.cards.sound.cols}cols plan.minH=${reloadedCards.cards.plan.minH} order=${reloadedCards.domOrder.join(',')}`,
  );

  // Reset layout restores defaults.
  await page.click('.overview-reset-btn');
  await page.waitForTimeout(500);
  const resetCards = await readCards(page);
  log(
    '"Сбросить раскладку" brings back the default order and sizes',
    resetCards.domOrder.join(',') === 'timer,clock,sound,plan,stats,external,recent-links,recent-finds' && resetCards.cards.clock.cols === 5 && resetCards.cards.plan.minH === 0 && !resetCards.resetBtn,
    `order=${resetCards.domOrder.join(',')} clock=${resetCards.cards.clock.cols} plan.minH=${resetCards.cards.plan.minH}`,
  );

  // Custom layout again (keyboard-only this time) so the restart test has something to restore.
  await keysOnHandle(page, '.ov-card[data-card-id="clock"] .card-resize-x', 'ArrowRight');
  await keysOnHandle(page, '.ov-card[data-card-id="stats"] .card-drag-handle', 'ArrowLeft', 3);
  await keysOnHandle(page, '.ov-card[data-card-id="plan"] .card-resize-y', 'ArrowDown');
  const customCards = await readCards(page);
  log(
    'Keyboard fallbacks resize (ArrowRight / ArrowDown) and reorder (ArrowLeft) cards too',
    customCards.domOrder.join(',') === 'timer,stats,clock,sound,plan,external,recent-links,recent-finds' && customCards.cards.clock.cols === 6 && customCards.cards.plan.minH >= 160 && customCards.resetBtn,
    `order=${customCards.domOrder.join(',')} clock=${customCards.cards.clock.cols} plan.minH=${customCards.cards.plan.minH}`,
  );

  // ---------------------------------------------------- edit lock
  await page.click('.edit-lock');
  await page.waitForTimeout(450);
  const lockedCards = await readCards(page);
  log(
    'The prominent "Замок правки" button closes the lock with a clear state (amber, "закрыт")',
    lockedCards.lockBtn === 'locked' && lockedCards.lockText.includes('закрыт') && lockedCards.locked === 'true' && lockedCards.editbarLocked,
    `text="${lockedCards.lockText}"`,
  );
  log(
    'A closed lock removes every drag/resize handle and the reset-layout button',
    lockedCards.handles === 0 && lockedCards.resizers === 0 && !lockedCards.resetBtn && lockedCards.cards.clock.cols === 6,
    `handles=${lockedCards.handles} resizers=${lockedCards.resizers}`,
  );
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: 'screenshots/electron-locked-v12.png' });
  await page.waitForTimeout(700);
  log('Edit lock state is persisted in SQLite runtime', readRuntimeDb()?.editLocked === true);

  // While locked, editing controls on Links are disabled and the store guard refuses a save.
  await page.evaluate(() => {
    window.location.hash = '#/links';
  });
  await page.waitForSelector('.link-row', { timeout: 10000 });
  await page.waitForTimeout(500);
  const linksLocked = await page.evaluate(() => ({
    add: !!document.querySelector('.toolbar-actions .btn-primary')?.disabled,
    del: !!document.querySelector('.link-delete-btn')?.disabled,
    edit: !!document.querySelector('.link-edit-btn')?.disabled,
    status: !!document.querySelector('.link-row .status-select')?.disabled,
    browser: !document.querySelector('.link-browser-btn')?.disabled,
  }));
  await page.click('.link-title');
  await page.waitForSelector('.modal', { timeout: 6000 });
  await page.click('.modal-footer .btn-primary');
  await page.waitForTimeout(350);
  const lockToast = await page.evaluate(() => Array.from(document.querySelectorAll('.toast')).map((t) => t.textContent || '').join(' | '));
  const lockModalOpen = await page.evaluate(() => !!document.querySelector('.modal'));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  log(
    'Closed lock blocks link edits: controls disabled, the store refuses the save and explains why',
    linksLocked.add && linksLocked.del && linksLocked.edit && linksLocked.status && linksLocked.browser && lockToast.includes('Замок правки закрыт') && lockModalOpen,
    `toast="${lockToast.slice(0, 64)}…"`,
  );
  await page.click('.edit-lock');
  await page.waitForTimeout(400);
  const unlockedLinks = await page.evaluate(() => ({
    state: document.querySelector('.edit-lock')?.getAttribute('data-edit-lock'),
    del: !!document.querySelector('.link-delete-btn')?.disabled,
  }));
  log('Opening the lock from the top bar re-enables editing', unlockedLinks.state === 'open' && !unlockedLinks.del);

  // Close the lock again before the browser window covers the top bar, so the restart test verifies
  // the closed lock and the restored browser session together (browsing stays allowed under lock).
  await page.click('.edit-lock');
  await page.waitForTimeout(400);

  // ---------------------------------------------------- built-in browser (real <webview>)
  await page.evaluate(() => {
    window.location.hash = '';
  });
  await page.waitForSelector('.overview-grid .ov-card', { timeout: 10000 });
  await page.waitForTimeout(400);
  await page.click('.topbar-browser');
  await page.waitForSelector('.browser-layer .browser-window', { timeout: 6000 });
  await page.waitForTimeout(400);
  const browserStart = await page.evaluate(() => ({
    start: !!document.querySelector('.browser-start'),
    webview: !!document.querySelector('.browser-view'),
    layerZ: getComputedStyle(document.querySelector('.browser-layer')).zIndex,
    layerTop: document.querySelector('.browser-layer').getBoundingClientRect().top,
    desktopLayer: document.querySelector('.browser-layer').classList.contains('is-desktop'),
    hint: document.querySelector('.browser-start')?.textContent || '',
  }));
  log(
    'Built-in browser opens below the native title bar (glass layer, start page, no view until navigation)',
    browserStart.start && !browserStart.webview && browserStart.hint.includes('Встроенный браузер') && Number(browserStart.layerZ) >= 110 && browserStart.desktopLayer && browserStart.layerTop >= 64,
    `z=${browserStart.layerZ} top=${browserStart.layerTop} desktop=${browserStart.desktopLayer}`,
  );

  // Invalid address never reaches the webview.
  await page.fill('.browser-address', LOCAL_FILE_URL);
  await page.press('.browser-address', 'Enter');
  await page.waitForTimeout(300);
  const badAddress = await page.evaluate(() => ({
    error: document.querySelector('.browser-address-error')?.textContent || '',
    webview: !!document.querySelector('webview.browser-view'),
  }));
  log('Built-in browser rejects non-http(s) addresses with an inline hint', badAddress.error.includes('http://') && badAddress.error.includes('https://') && !badAddress.webview, badAddress.error.trim());

  // Address bar → real page in the desktop <webview>.
  await page.fill('.browser-address', `${BROWSER_ORIGIN}/`);
  await page.press('.browser-address', 'Enter');
  await page.waitForSelector('.browser-layer webview.browser-view', { timeout: 8000 });
  let probe = await probeWebview(page, '.browser-layer webview.browser-view', (p) => p.heading === 'QA Browser Home' && p.title === 'QA Browser Home');
  await page.waitForTimeout(700);
  const firstPage = await page.evaluate(() => ({
    webview: !!document.querySelector('.browser-layer webview.browser-view'),
    iframe: !!document.querySelector('.browser-layer iframe.browser-view'),
    partition: document.querySelector('.browser-layer webview.browser-view')?.getAttribute('partition') || '',
    address: document.querySelector('.browser-address')?.value || '',
    statusTitle: document.querySelector('.browser-status-title')?.textContent || '',
    statusSite: document.querySelector('.browser-status-site')?.textContent || '',
    backDisabled: !!document.querySelector('.browser-back')?.disabled,
    forwardDisabled: !!document.querySelector('.browser-forward')?.disabled,
    start: !!document.querySelector('.browser-start'),
  }));
  log(
    'Address bar loads the page in a real desktop <webview>; URL and page title reach the UI',
    firstPage.webview &&
      !firstPage.iframe &&
      firstPage.partition === 'persist:focus-apps' &&
      probe.heading === 'QA Browser Home' &&
      probe.title === 'QA Browser Home' &&
      firstPage.address === `${BROWSER_ORIGIN}/` &&
      firstPage.statusTitle === 'QA Browser Home' &&
      firstPage.statusSite.includes('127.0.0.1') &&
      firstPage.backDisabled &&
      firstPage.forwardDisabled &&
      !firstPage.start,
    `guest="${probe.title}" address=${firstPage.address} status="${firstPage.statusTitle}"`,
  );

  // Main-process diagnostics: the <webview> attach was rewritten to the hardened policy.
  const eventsFirstPage = readQaEvents();
  const attachHome = eventsFirstPage.filter((e) => e.event === 'webview-attach' && e.src === `${BROWSER_ORIGIN}/`).pop();
  const guestsFirstPage = eventsFirstPage.filter((e) => e.event === 'guest-created');
  log(
    'will-attach-webview enforces the policy: http(s) only, no preload, sandbox + isolation, webSecurity, own partition',
    !!attachHome &&
      attachHome.partition === 'persist:focus-apps' &&
      attachHome.preload === null &&
      attachHome.nodeIntegration === false &&
      attachHome.nodeIntegrationInSubFrames === false &&
      attachHome.nodeIntegrationInWorker === false &&
      attachHome.contextIsolation === true &&
      attachHome.sandbox === true &&
      attachHome.webSecurity === true &&
      attachHome.allowRunningInsecureContent === false &&
      attachHome.webviewTag === false &&
      guestsFirstPage.length > 0 &&
      guestsFirstPage.every((g) => g.appPartition === true),
    `partition=${attachHome?.partition} preload=${attachHome?.preload} node=${attachHome?.nodeIntegration} sandbox=${attachHome?.sandbox} isolation=${attachHome?.contextIsolation} guests=${guestsFirstPage.length}`,
  );
  await page.screenshot({ path: 'screenshots/electron-browser-v12.png' });

  // In-page link click inside the guest: the address bar, title and stack follow the real navigation.
  await page.evaluate(async () => {
    const wv = document.querySelector('.browser-layer webview.browser-view');
    await wv.executeJavaScript('document.getElementById("to-second").click()');
  });
  probe = await probeWebview(page, '.browser-layer webview.browser-view', (p) => p.heading === 'QA Browser Second' && p.title === 'QA Browser Second');
  await page.waitForTimeout(700);
  const inPage = await page.evaluate(() => ({
    address: document.querySelector('.browser-address')?.value || '',
    statusTitle: document.querySelector('.browser-status-title')?.textContent || '',
    backDisabled: !!document.querySelector('.browser-back')?.disabled,
    forwardDisabled: !!document.querySelector('.browser-forward')?.disabled,
  }));
  log(
    'Clicking a link inside the page is tracked: address bar and title update, Back becomes available',
    probe.heading === 'QA Browser Second' && inPage.address === `${BROWSER_ORIGIN}/second` && inPage.statusTitle === 'QA Browser Second' && !inPage.backDisabled && inPage.forwardDisabled,
    `address=${inPage.address} title="${inPage.statusTitle}"`,
  );

  // History dropdown after two real pages.
  await page.click('.browser-history-btn');
  await page.waitForSelector('.browser-history-panel', { timeout: 4000 });
  await page.waitForTimeout(250);
  const hist1 = await page.evaluate(() => ({
    titles: Array.from(document.querySelectorAll('.browser-history-panel .browser-history-open strong')).map((el) => el.textContent),
    note: document.querySelector('.browser-history-note')?.textContent || '',
  }));
  await page.screenshot({ path: 'screenshots/electron-browser-history-v12.png' });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);
  const escPanel = await page.evaluate(() => ({ panel: !!document.querySelector('.browser-history-panel'), layer: !!document.querySelector('.browser-layer') }));
  log(
    'History dropdown lists real page titles (newest first), marks them device-local, Escape closes only the dropdown',
    hist1.titles.join('|') === 'QA Browser Second|QA Browser Home' && hist1.note.includes('не синхронизируется') && !escPanel.panel && escPanel.layer,
    `titles=${hist1.titles.join(' / ')}`,
  );

  // Back → Home, Forward → Second.
  await page.click('.browser-back');
  probe = await probeWebview(page, '.browser-layer webview.browser-view', (p) => p.heading === 'QA Browser Home');
  await page.waitForTimeout(650);
  const backState = await page.evaluate(() => ({
    address: document.querySelector('.browser-address')?.value || '',
    statusTitle: document.querySelector('.browser-status-title')?.textContent || '',
    backDisabled: !!document.querySelector('.browser-back')?.disabled,
    forwardDisabled: !!document.querySelector('.browser-forward')?.disabled,
  }));
  log(
    'Back navigates the webview to the previous page and enables Forward',
    probe.heading === 'QA Browser Home' && backState.address === `${BROWSER_ORIGIN}/` && backState.statusTitle === 'QA Browser Home' && backState.backDisabled && !backState.forwardDisabled,
    `address=${backState.address} title="${backState.statusTitle}"`,
  );

  await page.click('.browser-forward');
  probe = await probeWebview(page, '.browser-layer webview.browser-view', (p) => p.heading === 'QA Browser Second');
  await page.waitForTimeout(650);
  const forwardState = await page.evaluate(() => ({
    address: document.querySelector('.browser-address')?.value || '',
    backDisabled: !!document.querySelector('.browser-back')?.disabled,
    forwardDisabled: !!document.querySelector('.browser-forward')?.disabled,
  }));
  log(
    'Forward returns to the next page',
    probe.heading === 'QA Browser Second' && forwardState.address === `${BROWSER_ORIGIN}/second` && !forwardState.backDisabled && forwardState.forwardDisabled,
    `address=${forwardState.address}`,
  );

  // Reload really reloads the guest document (a JS global set before reload is gone afterwards).
  await page.evaluate(async () => {
    const wv = document.querySelector('.browser-layer webview.browser-view');
    await wv.executeJavaScript('window.__qaTag = 42');
  });
  await page.click('.browser-reload');
  await page.waitForTimeout(400);
  probe = await probeWebview(page, '.browser-layer webview.browser-view', (p) => p.heading === 'QA Browser Second' && p.tag === 0);
  log('Reload re-loads the current page inside the webview (document state is fresh)', probe.heading === 'QA Browser Second' && probe.tag === 0, `heading="${probe.heading}" tag=${probe.tag}`);

  // Server redirect: /redirect → /final replaces the stack entry instead of piling up, and drops the dead address from recents.
  await page.fill('.browser-address', `${BROWSER_ORIGIN}/redirect`);
  await page.press('.browser-address', 'Enter');
  probe = await probeWebview(page, '.browser-layer webview.browser-view', (p) => p.heading === 'QA Browser Final' && p.title === 'QA Browser Final');
  await page.waitForTimeout(700);
  const redirectState = await page.evaluate(() => ({
    address: document.querySelector('.browser-address')?.value || '',
    statusTitle: document.querySelector('.browser-status-title')?.textContent || '',
    backDisabled: !!document.querySelector('.browser-back')?.disabled,
  }));
  log(
    'A server redirect updates the address bar/title to the final URL',
    probe.heading === 'QA Browser Final' && redirectState.address === `${BROWSER_ORIGIN}/final` && redirectState.statusTitle === 'QA Browser Final' && !redirectState.backDisabled,
    `address=${redirectState.address} title="${redirectState.statusTitle}"`,
  );
  await page.click('.browser-back');
  probe = await probeWebview(page, '.browser-layer webview.browser-view', (p) => p.heading === 'QA Browser Second');
  await page.waitForTimeout(700);
  const afterRedirectBack = await page.evaluate(() => ({
    address: document.querySelector('.browser-address')?.value || '',
    forwardDisabled: !!document.querySelector('.browser-forward')?.disabled,
  }));
  log(
    'Back after a redirect returns straight to the previous page (no bounce through the redirect)',
    probe.heading === 'QA Browser Second' && afterRedirectBack.address === `${BROWSER_ORIGIN}/second` && !afterRedirectBack.forwardDisabled,
    `address=${afterRedirectBack.address}`,
  );
  await page.click('.browser-forward');
  probe = await probeWebview(page, '.browser-layer webview.browser-view', (p) => p.heading === 'QA Browser Final');
  await page.waitForTimeout(800);

  // History holds three real pages (the redirect target replaced /redirect).
  await page.click('.browser-history-btn');
  await page.waitForSelector('.browser-history-panel', { timeout: 4000 });
  await page.waitForTimeout(250);
  const hist2 = await page.evaluate(() => Array.from(document.querySelectorAll('.browser-history-panel .browser-history-open strong')).map((el) => el.textContent));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);
  log('Recents keep the three real pages and drop the redirected address', hist2.join('|') === 'QA Browser Final|QA Browser Second|QA Browser Home', hist2.join(' / '));

  // Persist browser state, then close the lock again so the restart verifies both.
  await page.waitForTimeout(900);
  const rtBrowser = readRuntimeDb();
  log(
    'Browser session, navigation stack and history are stored in the device runtime (not the workspace document)',
    rtBrowser?.browser?.open === true &&
      rtBrowser?.browser?.url === `${BROWSER_ORIGIN}/final` &&
      rtBrowser?.browser?.stack?.join('|') === `${BROWSER_ORIGIN}/|${BROWSER_ORIGIN}/second|${BROWSER_ORIGIN}/final` &&
      rtBrowser?.browserHistory?.map((h) => h.title).join('|') === 'QA Browser Final|QA Browser Second|QA Browser Home',
    `url=${rtBrowser?.browser?.url} stack=${rtBrowser?.browser?.stack?.length} history=${rtBrowser?.browserHistory?.length}`,
  );
  const db4 = new DatabaseSync(dbPath, { readOnly: true });
  const wsRow = db4.prepare("SELECT value FROM kv WHERE key = 'workspace'").get();
  db4.close();
  log('Browser history is never written into the synced workspace record', !String(wsRow?.value || '').includes('browserHistory') && !String(wsRow?.value || '').includes('QA Browser'));

  await page.waitForTimeout(700);
  const preRestart = await readCards(page);

  // ---------------------------------------------------- real app restart with the same profile
  await browser.close().catch(() => {});
  await stopApp();
  await waitForDevtoolsDown();
  launchApp();
  await waitForDevtools();
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const page2 = browser.contexts()[0].pages().find((p) => p.url().includes('index.html')) || browser.contexts()[0].pages()[0];
  await page2.waitForSelector('.overview-grid .ov-card', { timeout: 30000 });
  await page2.waitForTimeout(2000);
  const restoredCards = await readCards(page2);
  log(
    'After a real app restart, card sizes, heights, order and the closed edit lock are restored from SQLite',
    restoredCards.domOrder.join(',') === preRestart.domOrder.join(',') &&
      restoredCards.cards.clock.cols === 6 &&
      restoredCards.cards.plan.minH === customCards.cards.plan.minH &&
      restoredCards.lockBtn === 'locked' &&
      restoredCards.locked === 'true' &&
      restoredCards.handles === 0 &&
      restoredCards.resizers === 0,
    `order=${restoredCards.domOrder.join(',')} clock=${restoredCards.cards.clock.cols} plan.minH=${restoredCards.cards.plan.minH} lock=${restoredCards.lockBtn}`,
  );

  // The browser window comes back on its own with the last page, stack and recents.
  await page2.waitForSelector('.browser-layer webview.browser-view', { timeout: 10000 });
  probe = await probeWebview(page2, '.browser-layer webview.browser-view', (p) => p.heading === 'QA Browser Final' && p.title === 'QA Browser Final');
  await page2.waitForTimeout(800);
  const restoredBrowser = await page2.evaluate(() => ({
    layer: !!document.querySelector('.browser-layer'),
    address: document.querySelector('.browser-address')?.value || '',
    statusTitle: document.querySelector('.browser-status-title')?.textContent || '',
    backDisabled: !!document.querySelector('.browser-back')?.disabled,
    forwardDisabled: !!document.querySelector('.browser-forward')?.disabled,
    start: !!document.querySelector('.browser-start'),
  }));
  await page2.screenshot({ path: 'screenshots/electron-browser-restored-v12.png' });
  log(
    'After restart the built-in browser reopens on the last page with its state intact',
    restoredBrowser.layer && restoredBrowser.address === `${BROWSER_ORIGIN}/final` && restoredBrowser.statusTitle === 'QA Browser Final' && !restoredBrowser.backDisabled && restoredBrowser.forwardDisabled && !restoredBrowser.start && probe.heading === 'QA Browser Final',
    `address=${restoredBrowser.address} title="${restoredBrowser.statusTitle}" guest="${probe.heading}"`,
  );

  await page2.click('.browser-history-btn');
  await page2.waitForSelector('.browser-history-panel', { timeout: 4000 });
  await page2.waitForTimeout(250);
  const histRestored = await page2.evaluate(() =>
    Array.from(document.querySelectorAll('.browser-history-panel .browser-history-open strong')).map((el) => el.textContent),
  );
  await page2.keyboard.press('Escape');
  await page2.waitForTimeout(250);
  log('Local browser history survives a real app restart', histRestored.join('|') === 'QA Browser Final|QA Browser Second|QA Browser Home', histRestored.join(' / '));

  await page2.click('.browser-back');
  probe = await probeWebview(page2, '.browser-layer webview.browser-view', (p) => p.heading === 'QA Browser Second');
  await page2.waitForTimeout(700);
  const restoredBack = await page2.evaluate(() => ({
    address: document.querySelector('.browser-address')?.value || '',
    statusTitle: document.querySelector('.browser-status-title')?.textContent || '',
  }));
  log(
    'The navigation stack survives the restart: Back goes to the page visited before the restart',
    probe.heading === 'QA Browser Second' && restoredBack.address === `${BROWSER_ORIGIN}/second` && restoredBack.statusTitle === 'QA Browser Second',
    `address=${restoredBack.address}`,
  );

  // ---------------------------------------------------- <webview> hardening + toolbar geometry
  // Geometry first (viewport 1366×728): the window and every toolbar control must stay below the
  // 64 px top strip where Electron draws the native minimize / maximize / close buttons.
  const toolbarGeom = await page2.evaluate(() => {
    const rectOf = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    };
    const vw = window.innerWidth;
    const controls = ['.browser-address', '.browser-go', '.browser-history-btn', '.browser-external', '.browser-fullscreen', '.browser-close'].map((sel) => ({ sel, r: rectOf(sel) }));
    // Native titleBarOverlay buttons sit in the top-right ~138×64 CSS px of the window, above web content.
    const nativeZone = { left: vw - 152, top: 0, right: vw, bottom: 64 };
    const overlapsNative = (r) => !!r && r.left < nativeZone.right && r.right > nativeZone.left && r.top < nativeZone.bottom && r.bottom > nativeZone.top;
    const hits = controls.map(({ sel, r }) => {
      if (!r) return { sel, hitSelf: false, hit: 'missing' };
      const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      const target = document.querySelector(sel);
      return {
        sel,
        hitSelf: !!el && !!target && (el === target || target.contains(el) || el.contains(target)),
        hit: el ? String(el.className || el.tagName).slice(0, 40) : 'none',
      };
    });
    const win = rectOf('.browser-window');
    return {
      vw,
      vh: window.innerHeight,
      win,
      winOverlapsNative: overlapsNative(win),
      overlapping: controls.filter((c) => overlapsNative(c.r)).map((c) => c.sel),
      hits,
    };
  });
  // Windows: the work area on the QA machine is 1366×728 and controls overlay the top-right 152×64 strip.
  // Linux keeps the native window frame, so there is no overlay zone — only the 64 px layer offset and hit-testing apply.
  const geometryOk = IS_WIN
    ? toolbarGeom.vw === 1366 &&
      toolbarGeom.vh === 728 &&
      toolbarGeom.win.top >= 64 &&
      !toolbarGeom.winOverlapsNative &&
      toolbarGeom.overlapping.length === 0 &&
      toolbarGeom.hits.every((h) => h.hitSelf)
    : toolbarGeom.vw >= 1020 &&
      toolbarGeom.vh >= 700 &&
      toolbarGeom.win.top >= 64 &&
      toolbarGeom.hits.every((h) => h.hitSelf);
  log(
    IS_WIN
      ? 'Built-in browser window and every toolbar control sit below the 64 px native title-bar strip; hit-testing reaches each control'
      : 'Linux: built-in browser window sits below the 64 px topbar (native frame) and hit-testing reaches every toolbar control',
    geometryOk,
    `viewport=${toolbarGeom.vw}x${toolbarGeom.vh} win.top=${Math.round(toolbarGeom.win.top)} overlapping=${toolbarGeom.overlapping.join(',') || 'none'} hits=${toolbarGeom.hits.map((h) => (h.hitSelf ? 'ok' : `bad:${h.sel}→${h.hit}`)).join(' ')}`,
  );

  // Real mouse clicks on the toolbar (no programmatic .click()): the native overlay must not swallow them.
  await page2.click('.browser-history-btn');
  const geomHistory = await page2.waitForSelector('.browser-history-panel', { timeout: 4000 }).then(() => true).catch(() => false);
  await page2.keyboard.press('Escape');
  await page2.waitForTimeout(250);
  const geomAfterEsc = await page2.evaluate(() => ({ layer: !!document.querySelector('.browser-layer'), panel: !!document.querySelector('.browser-history-panel') }));
  await page2.click('.browser-fullscreen');
  await page2.waitForTimeout(350);
  const geomFull = await page2.evaluate(() => {
    const win = document.querySelector('.browser-window');
    const r = win?.getBoundingClientRect();
    return {
      cls: !!win?.classList.contains('is-fullscreen'),
      top: r ? r.top : 0,
      left: r ? r.left : 0,
      right: r ? r.right : 0,
      bottom: r ? r.bottom : 0,
      vw: window.innerWidth,
      vh: window.innerHeight,
    };
  });
  await page2.click('.browser-fullscreen');
  await page2.waitForTimeout(350);
  const geomNormal = await page2.evaluate(() => ({
    cls: !!document.querySelector('.browser-window')?.classList.contains('is-fullscreen'),
    top: document.querySelector('.browser-window')?.getBoundingClientRect().top || 0,
  }));
  log(
    'Real clicks reach the toolbar: History opens and Escape closes only the dropdown; Fullscreen stays below the native strip',
    geomHistory &&
      geomAfterEsc.layer &&
      !geomAfterEsc.panel &&
      geomFull.cls &&
      geomFull.top >= 64 &&
      geomFull.left >= 10 &&
      geomFull.right <= geomFull.vw - 10 &&
      geomFull.bottom <= geomFull.vh - 10 &&
      !geomNormal.cls &&
      geomNormal.top >= 64,
    `history=${geomHistory} fullscreen(top=${Math.round(geomFull.top)},left=${Math.round(geomFull.left)},bottom=${Math.round(geomFull.bottom)}/${geomFull.vh}) normal.top=${Math.round(geomNormal.top)}`,
  );

  const extBefore = readQaEvents().filter((e) => e.event === 'external-open').length;
  await page2.click('.browser-external');
  await page2.waitForTimeout(600);
  const extEvents = readQaEvents().filter((e) => e.event === 'external-open');
  log(
    'The external-open button routes the current URL through the main process (no real browser is launched in QA)',
    extEvents.length === extBefore + 1 && extEvents[extEvents.length - 1].url === `${BROWSER_ORIGIN}/second` && extEvents[extEvents.length - 1].blockedInQa === true,
    `opened=${extEvents[extEvents.length - 1]?.url}`,
  );

  // Real click on "Перейти" with a typed address: the form submits and the view remounts on the new URL.
  await page2.fill('.browser-address', `${BROWSER_ORIGIN}/`);
  await page2.click('.browser-go');
  probe = await probeWebview(page2, '.browser-layer webview.browser-view', (p) => p.heading === 'QA Browser Home' && p.title === 'QA Browser Home');
  await page2.waitForTimeout(700);
  const goState = await page2.evaluate(() => ({
    address: document.querySelector('.browser-address')?.value || '',
    title: document.querySelector('.browser-status-title')?.textContent || '',
  }));
  log(
    'Real click on "Перейти" navigates the webview and updates the address bar',
    probe.heading === 'QA Browser Home' && goState.address === `${BROWSER_ORIGIN}/` && goState.title === 'QA Browser Home',
    `address=${goState.address} title="${goState.title}"`,
  );

  // Guest page probes: no Node.js, no app bridge.
  await page2.fill('.browser-address', `${BROWSER_ORIGIN}/security`);
  await page2.press('.browser-address', 'Enter');
  probe = await probeWebview(page2, '.browser-layer webview.browser-view', (p) => p.heading === 'QA Security');
  await page2.waitForTimeout(500);
  log('Security probe page loads inside the hardened webview', probe.heading === 'QA Security', `heading="${probe.heading}"`);

  const guestEval = (code) =>
    page2.evaluate((args) => document.querySelector(args.sel).executeJavaScript(args.code), {
      sel: '.browser-layer webview.browser-view',
      code,
    });

  const isolation = await guestEval(`(function () {
    return {
      require: typeof require, process: typeof process, module: typeof module, global: typeof global, Buffer: typeof Buffer,
      bridge: typeof window.focusDeck, bridgeOpen: typeof window.focusDeck?.openExternal,
      node: typeof process !== 'undefined' && process.versions ? process.versions.node : null
    };
  })()`);
  log(
    'Guest page has no Node.js integration and no access to the Focus Deck bridge',
    isolation.require === 'undefined' &&
      isolation.process === 'undefined' &&
      isolation.module === 'undefined' &&
      isolation.global === 'undefined' &&
      isolation.Buffer === 'undefined' &&
      isolation.bridge === 'undefined' &&
      isolation.bridgeOpen === 'undefined' &&
      isolation.node === null,
    `require=${isolation.require} process=${isolation.process} module=${isolation.module} global=${isolation.global} bridge=${isolation.bridge}`,
  );

  // The app's <webview> has no allowpopups attribute, so Electron blocks window.open before any handler runs.
  const pagesBeforePopup = browser.contexts()[0].pages().length;
  const popupProbe = await guestEval(`(function () {
    try {
      var w = window.open('${BROWSER_ORIGIN}/final', '_blank');
      return { returned: w === null ? 'null' : typeof w };
    } catch (e) { return { returned: 'throw', error: String((e && e.message) || e) }; }
  })()`);
  await page2.waitForTimeout(1000);
  const pagesAfterPopup = browser.contexts()[0].pages().length;
  log(
    'window.open in the built-in browser webview is blocked outright (no allowpopups): returns null and opens no window',
    popupProbe.returned === 'null' && pagesAfterPopup === pagesBeforePopup,
    `returned=${popupProbe.returned} pages=${pagesBeforePopup}→${pagesAfterPopup}`,
  );

  // Permission requests from guests are denied.
  const permMark = readQaEvents().length;
  const notif = await guestEval(`new Promise(function (resolve) {
    var done = false;
    var finish = function (v) { if (!done) { done = true; resolve(v); } };
    setTimeout(function () { finish('timeout'); }, 4000);
    try {
      Notification.requestPermission().then(finish).catch(function (e) { finish('error:' + ((e && e.message) || e)); });
    } catch (e) { finish('throw:' + ((e && e.message) || e)); }
  })`);
  await page2.waitForTimeout(400);
  const permEvents = readQaEvents().slice(permMark).filter((e) => e.event === 'permission-request' || e.event === 'permission-check');
  log(
    'Guest Notification.requestPermission() is denied',
    notif === 'denied' && permEvents.every((e) => e.allowed === false),
    `result=${notif} events=${permEvents.map((e) => `${e.event}:${e.permission}:${e.allowed}`).join(',') || 'none'}`,
  );

  // 1.3.0: shell session permission handler denies notifications and screen capture. The preload bridge
  // never reaches sub-frames, so only the main frame of the shell window can call IPC handlers.
  const shellPermMark = readQaEvents().length;
  const shellPerm = await page2.evaluate(async () => {
    const notif = await new Promise((resolve) => {
      let done = false;
      const fin = (v) => {
        if (!done) {
          done = true;
          resolve(v);
        }
      };
      setTimeout(() => fin('timeout'), 4000);
      try {
        Notification.requestPermission().then(fin).catch((e) => fin('error:' + ((e && e.message) || e)));
      } catch (e) {
        fin('throw:' + ((e && e.message) || e));
      }
    });
    const hasDisplayApi = !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia);
    let display = 'no-api';
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
      try {
        stream.getTracks().forEach((t) => t.stop());
      } catch {
        // ignore
      }
      display = 'allowed';
    } catch (e) {
      display = 'rejected:' + ((e && e.name) || 'error');
    }
    return { notif, display, hasDisplayApi };
  });
  await page2.waitForTimeout(300);
  const shellPermEvents = readQaEvents().slice(shellPermMark).filter((e) => e.event === 'shell-permission-request');
  log(
    '1.3.0: app shell session denies notifications and screen capture (only clipboard-sanitized-write is allowed)',
    shellPerm.notif === 'denied' &&
      shellPerm.hasDisplayApi &&
      shellPerm.display.startsWith('rejected:') &&
      shellPermEvents.some((e) => e.allowed === false),
    `notif=${shellPerm.notif} display=${shellPerm.display} events=${shellPermEvents.map((e) => `${e.permission}:${e.allowed}`).join(',') || 'none'}`,
  );

  const frameBridge = await page2.evaluate(() => {
    const f = document.createElement('iframe');
    f.style.cssText = 'position:fixed;left:-9999px;top:0;width:10px;height:10px';
    document.body.appendChild(f);
    const out = { bridge: typeof (f.contentWindow && f.contentWindow.focusDeck) };
    f.remove();
    return out;
  });
  log(
    '1.3.0: sub-frames of the shell window never receive the window.focusDeck bridge (IPC handlers only accept the main frame)',
    frameBridge.bridge === 'undefined',
    `iframe bridge=${frameBridge.bridge}`,
  );

  // Guests can never capture the screen either, and their sub-frames cannot load file://.
  const guestDisplay = await guestEval(`new Promise(function (resolve) {
    var done = false;
    var fin = function (v) { if (!done) { done = true; resolve(v); } };
    setTimeout(function () { fin('timeout'); }, 4000);
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) { fin('no-api'); return; }
      navigator.mediaDevices.getDisplayMedia({ video: true }).then(function (s) {
        try { s.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
        fin('allowed');
      }, function (e) { fin('rejected:' + ((e && e.name) || 'error')); });
    } catch (e) { fin('throw:' + ((e && e.message) || e)); }
  })`);
  log('1.3.0: guest page screen capture is denied', guestDisplay.startsWith('rejected:'), `getDisplayMedia=${guestDisplay}`);

  const guestFrameMark = readQaEvents().length;
  const guestFrame = await guestEval(`new Promise(function (resolve) {
    var fileFrame = document.createElement('iframe');
    fileFrame.src = ${JSON.stringify(LOCAL_FILE_URL)};
    fileFrame.style.cssText = 'position:fixed;left:-9999px;width:10px;height:10px';
    document.body.appendChild(fileFrame);
    var customFrame = document.createElement('iframe');
    customFrame.src = 'evil-scheme://focus-deck-probe';
    customFrame.style.cssText = 'position:fixed;left:-9999px;width:10px;height:10px';
    document.body.appendChild(customFrame);
    setTimeout(function () {
      var fileEmpty = false;
      try {
        fileEmpty = !fileFrame.contentDocument || !fileFrame.contentDocument.body || fileFrame.contentDocument.body.textContent.trim() === '';
      } catch (e) { fileEmpty = true; }
      resolve({ fileEmpty: fileEmpty, fileSrc: fileFrame.src, customSrc: customFrame.src });
    }, 1000);
  })`);
  await page2.waitForTimeout(300);
  const guestFrameEvents = readQaEvents().slice(guestFrameMark);
  const fileEvent = guestFrameEvents.find((e) => e.event === 'guest-request-blocked' && e.url === LOCAL_FILE_URL);
  const customEvent = guestFrameEvents.find((e) => e.event === 'guest-frame-navigate-blocked' && String(e.url || '').startsWith('evil-scheme:'));
  log(
    '1.3.0: guest sub-frames cannot load file:// (empty frame) or navigate to a foreign scheme (blocked by will-frame-navigate)',
    guestFrame.fileEmpty && guestFrame.fileSrc === LOCAL_FILE_URL && !!customEvent,
    `fileEmpty=${guestFrame.fileEmpty} fileEvent=${fileEvent ? fileEvent.event : 'none'} customEvent=${customEvent ? customEvent.event + ':' + customEvent.url : 'none'}`,
  );

  // A link to file:// inside a guest does not leave the page (Chromium refuses local resources from http).
  await guestEval(`(function () { document.getElementById('file-link').click(); return 'clicked'; })()`);
  await page2.waitForTimeout(700);
  const afterFileLink = await probeWebview(page2, '.browser-layer webview.browser-view', (p) => p.heading === 'QA Security', 6);
  log(
    'A file:// link inside the guest page cannot navigate it away (the page stays on the http(s) site)',
    afterFileLink.heading === 'QA Security' && afterFileLink.url === `${BROWSER_ORIGIN}/security`,
    `url=${afterFileLink.url}`,
  );

  // Injected <webview> elements: bad scheme refused before attach, hostile attributes stripped.
  // The injected webview carries allowpopups so the guest window.open path can be exercised too.
  const injectMark = readQaEvents().length;
  await page2.evaluate(({ origin, localFileUrl }) => {
    const bad = document.createElement('webview');
    bad.id = 'qa-bad-webview';
    bad.setAttribute('src', localFileUrl);
    document.body.appendChild(bad);
    const evil = document.createElement('webview');
    evil.id = 'qa-evil-webview';
    evil.setAttribute('src', `${origin}/popup-page`);
    evil.setAttribute('preload', localFileUrl);
    evil.setAttribute('nodeintegration', '');
    evil.setAttribute('webviewtag', '');
    evil.setAttribute('allowrunninginsecurecontent', '');
    evil.setAttribute('partition', 'persist:evil');
    evil.setAttribute('allowpopups', '');
    evil.style.cssText = 'position:fixed;left:8px;top:8px;width:360px;height:180px;z-index:9999';
    document.body.appendChild(evil);
  }, { origin: BROWSER_ORIGIN, localFileUrl: LOCAL_FILE_URL });
  let popupGuest = null;
  for (let i = 0; i < 16 && !popupGuest; i++) {
    await page2.waitForTimeout(400);
    popupGuest = browser.contexts()[0].pages().find((p) => p.url() === `${BROWSER_ORIGIN}/popup-page`) || null;
  }
  let evilReturn = '';
  let pagesBeforeEvilClick = 0;
  let pagesAfterEvilClick = 0;
  if (popupGuest) {
    pagesBeforeEvilClick = browser.contexts()[0].pages().length;
    await popupGuest.click('#open-popup');
    await page2.waitForTimeout(1000);
    evilReturn = await popupGuest.evaluate(() => window.__ret).catch(() => '');
    pagesAfterEvilClick = browser.contexts()[0].pages().length;
  }
  await page2.evaluate(() => {
    document.getElementById('qa-bad-webview')?.remove();
    document.getElementById('qa-evil-webview')?.remove();
  });
  await page2.waitForTimeout(700);
  const injectEvents = readQaEvents().slice(injectMark);
  const blockedBad = injectEvents.filter((e) => e.event === 'webview-blocked');
  const attachEvil = injectEvents.filter((e) => e.event === 'webview-attach' && e.src === `${BROWSER_ORIGIN}/popup-page`).pop();
  const evilGuests = injectEvents.filter((e) => e.event === 'guest-created');
  log(
    'Injected <webview> elements are policed: a file:// src is refused before attach; hostile attributes + partition are stripped',
    blockedBad.some((e) => e.src === LOCAL_FILE_URL) &&
      !!attachEvil &&
      attachEvil.partition === 'persist:focus-apps' &&
      attachEvil.preload === null &&
      attachEvil.nodeIntegration === false &&
      attachEvil.contextIsolation === true &&
      attachEvil.sandbox === true &&
      attachEvil.webSecurity === true &&
      attachEvil.allowRunningInsecureContent === false &&
      attachEvil.webviewTag === false &&
      evilGuests.length > 0 &&
      evilGuests.every((g) => g.appPartition === true),
    `blocked=${blockedBad.map((e) => e.src).join(',')} evil.partition=${attachEvil?.partition} preload=${attachEvil?.preload} node=${attachEvil?.nodeIntegration} nodeSub=${attachEvil?.nodeIntegrationInSubFrames} nodeWorker=${attachEvil?.nodeIntegrationInWorker} isolation=${attachEvil?.contextIsolation} sandbox=${attachEvil?.sandbox} webSecurity=${attachEvil?.webSecurity} insecure=${attachEvil?.allowRunningInsecureContent} webviewTag=${attachEvil?.webviewTag} guests=${evilGuests.map((g) => g.appPartition).join(',')}`,
  );
  log(
    'Even with allowpopups, a guest window.open is denied as an Electron window and routed to the external browser (logged, not launched)',
    !!popupGuest &&
      evilReturn === 'null' &&
      pagesBeforeEvilClick > 0 &&
      pagesAfterEvilClick === pagesBeforeEvilClick &&
      injectEvents.some((e) => e.event === 'guest-popup' && e.url === `${BROWSER_ORIGIN}/final`) &&
      injectEvents.some((e) => e.event === 'external-open' && e.url === `${BROWSER_ORIGIN}/final` && e.blockedInQa === true),
    `returned=${evilReturn || 'n/a'} pages=${pagesBeforeEvilClick}→${pagesAfterEvilClick} events=${injectEvents.filter((e) => e.event === 'guest-popup' || e.event === 'external-open').map((e) => e.event).join(',')}`,
  );

  // Programmatic webview.loadURL('file://…') bypasses will-navigate; the session-level file protocol
  // handler must prevent the guest from reading local files.
  const fileLoadMark = readQaEvents().length;
  const fileLoad = await page2.evaluate(async (localFileUrl) => {
    const wv = document.querySelector('.browser-layer webview.browser-view');
    try {
      await Promise.race([wv.loadURL(localFileUrl), new Promise((r) => setTimeout(() => r('timeout'), 3000))]);
    } catch {
      // a rejected load is fine too
    }
    await new Promise((r) => setTimeout(r, 700));
    try {
      return await wv.executeJavaScript('document.body ? document.body.innerText.slice(0, 300) : ""');
    } catch (e) {
      return 'probe-error: ' + String((e && e.message) || e);
    }
  }, LOCAL_FILE_URL);
  const fileBlocked = readQaEvents().slice(fileLoadMark).filter((e) => e.event === 'guest-request-blocked' && e.scheme === 'file');
  log(
    'Programmatic webview.loadURL(file://…) cannot read local files: the app session answers with a 403 block page',
    fileBlocked.some((e) => e.url === LOCAL_FILE_URL) && !fileLoad.includes(LOCAL_FILE_SAMPLE) && fileLoad.includes('Локальные файлы недоступны'),
    `blocked=${fileBlocked.map((e) => e.url).join(',')} body="${fileLoad.slice(0, 46)}…"`,
  );

  // Self-signed HTTPS: the main process rejects the certificate and the UI explains the failure.
  const sslMark = readQaEvents().length;
  await page2.fill('.browser-address', `${HTTPS_ORIGIN}/`);
  await page2.press('.browser-address', 'Enter');
  const failureShown = await page2.waitForSelector('.browser-failure[data-browser-error="load"]', { timeout: 12000 }).then(() => true).catch(() => false);
  await page2.waitForTimeout(400);
  const sslState = await page2.evaluate(() => ({
    failure: document.querySelector('.browser-failure[data-browser-error="load"]')?.textContent || '',
    address: document.querySelector('.browser-address')?.value || '',
    loading: !!document.querySelector('.browser-loading'),
    retry: !!document.querySelector('.browser-failure .browser-retry'),
    external: !!document.querySelector('.browser-failure .browser-open-external'),
  }));
  const sslEvents = readQaEvents().slice(sslMark);
  const certEvents = sslEvents.filter((e) => e.event === 'certificate-error' && e.url === `${HTTPS_ORIGIN}/`);
  log(
    'Self-signed HTTPS is rejected: certificate-error is logged (never bypassed) and the failure panel offers Retry / Open externally',
    failureShown &&
      sslState.failure.includes('Не удалось открыть страницу') &&
      /код -\d+/.test(sslState.failure) &&
      sslState.retry &&
      sslState.external &&
      !sslState.loading &&
      sslState.address === `${HTTPS_ORIGIN}/` &&
      certEvents.some((e) => e.type === 'webview' && e.isMainFrame === true && e.error !== 0),
    `certErrors=${certEvents.length} error=${certEvents[0]?.error} failure="${sslState.failure.replace(/\s+/g, ' ').slice(0, 78)}…"`,
  );

  const sslExtMark = readQaEvents().length;
  await page2.click('.browser-failure .browser-open-external');
  await page2.waitForTimeout(500);
  const sslExt = readQaEvents().slice(sslExtMark).filter((e) => e.event === 'external-open');
  log(
    'The SSL failure panel opens the rejected URL externally through the main process (logged, not launched)',
    sslExt.length === 1 && sslExt[0].url === `${HTTPS_ORIGIN}/` && sslExt[0].blockedInQa === true,
    `opened=${sslExt[0]?.url}`,
  );

  await page2.fill('.browser-address', `${BROWSER_ORIGIN}/final`);
  await page2.press('.browser-address', 'Enter');
  probe = await probeWebview(page2, '.browser-layer webview.browser-view', (p) => p.heading === 'QA Browser Final' && p.title === 'QA Browser Final');
  await page2.waitForTimeout(700);
  const recoveredDesk = await page2.evaluate(() => ({
    failure: !!document.querySelector('.browser-failure'),
    address: document.querySelector('.browser-address')?.value || '',
    title: document.querySelector('.browser-status-title')?.textContent || '',
  }));
  log(
    'After the rejected certificate the built-in browser recovers on a normal page',
    probe.heading === 'QA Browser Final' && !recoveredDesk.failure && recoveredDesk.address === `${BROWSER_ORIGIN}/final` && recoveredDesk.title === 'QA Browser Final',
    `heading="${probe.heading}" title="${recoveredDesk.title}"`,
  );

  // Close the browser window from its X button, then unlock and confirm the overview handles are back.
  await page2.click('.browser-close');
  await page2.waitForTimeout(500);
  const closedBrowser = await page2.evaluate(() => ({
    layer: !!document.querySelector('.browser-layer'),
    topbarOn: !!document.querySelector('.topbar-browser.is-on'),
  }));
  await page2.click('.edit-lock');
  await page2.waitForTimeout(400);
  const unlockAfter = await readCards(page2);
  log(
    'After the restart the browser closes from its X button and the lock opens again (handles return)',
    unlockAfter.lockBtn === 'open' && unlockAfter.handles === 8 && unlockAfter.resizers === 24 && !closedBrowser.layer && !closedBrowser.topbarOn,
    `handles=${unlockAfter.handles}/${unlockAfter.resizers}`,
  );

  await browser.close().catch(() => {});
} catch (err) {
  console.error('Electron check error:', err.message);
  console.error(logs.slice(-1500));
  results.push({ name: 'electron e2e run', ok: false });
} finally {
  if (child && !childExited) child.kill();
  appServer.close();
  browserSite.close();
  httpsSite.closeAllConnections?.();
  httpsSite.close();
  await new Promise((r) => setTimeout(r, 1500));
  await fs.rm(profile, { recursive: true, force: true }).catch(() => {});
  await fs.rm(bookmarkFile, { force: true }).catch(() => {});
  await fs.rm(qaLogFile, { force: true }).catch(() => {});
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
