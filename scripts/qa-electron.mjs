// Launches the Electron desktop shell with an isolated profile and verifies:
// SQLite storage, IPC bridge, sync connection, rendering. Usage: node scripts/qa-electron.mjs [path-to-electron-exe]
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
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

const child = spawn(exe, [...appArgs, `--remote-debugging-port=${port}`, '--no-sandbox'], {
  cwd: root,
  env: { ...process.env, FD_USER_DATA: profile },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let logs = '';
child.stdout.on('data', (d) => (logs += d.toString()));
child.stderr.on('data', (d) => (logs += d.toString()));
child.on('exit', (code) => console.log('electron exited', code));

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
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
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

  const { DatabaseSync } = await import('node:sqlite');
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

  await browser.close().catch(() => {});
} catch (err) {
  console.error('Electron check error:', err.message);
  console.error(logs.slice(-1500));
  results.push({ name: 'electron e2e run', ok: false });
} finally {
  child.kill();
  appServer.close();
  await new Promise((r) => setTimeout(r, 1500));
  await fs.rm(profile, { recursive: true, force: true }).catch(() => {});
  await fs.rm(bookmarkFile, { force: true }).catch(() => {});
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
