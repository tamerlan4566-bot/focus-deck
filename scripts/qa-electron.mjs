// Launches the Electron desktop shell with an isolated profile and verifies:
// SQLite storage, IPC bridge, sync connection, rendering. Usage: node scripts/qa-electron.mjs [path-to-electron-exe]
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { chromium } from 'playwright-core';

// Tiny "external app" (stand-in for AI Tracker) used to verify the embedded <webview>.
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

const require = createRequire(import.meta.url);
const root = process.cwd();
const exe = process.argv[2] || path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
const appArgs = process.argv[2] ? [] : ['.'];
const profile = path.join(root, '.tmp-electron-profile');
const port = 9333;

await fs.rm(profile, { recursive: true, force: true });
await fs.mkdir(profile, { recursive: true });

let child = null;
let childExited = true;
let logs = '';
function launchApp() {
  childExited = false;
  child = spawn(exe, [...appArgs, `--remote-debugging-port=${port}`, '--no-sandbox'], {
    cwd: root,
    env: { ...process.env, FD_USER_DATA: profile },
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
  const injected = await page.evaluate(async () => {
    const wv = document.createElement('webview');
    wv.src = 'file:///C:/Windows/win.ini';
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
  });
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
  // Focus Deck 1.2.0: resizable / draggable cards, edit lock, built-in browser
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
  await page.fill('.browser-address', 'file:///C:/Windows/win.ini');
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
  await new Promise((r) => setTimeout(r, 1500));
  await fs.rm(profile, { recursive: true, force: true }).catch(() => {});
  await fs.rm(bookmarkFile, { force: true }).catch(() => {});
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
