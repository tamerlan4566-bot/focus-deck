// Web QA for 1.1.0 features: connected apps via iframe, command palette, bookmark import.
// Usage: start `npx vite preview --host 127.0.0.1 --port 4180 --strictPort`, then `node scripts/qa-web-features.mjs`.
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright-core';

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const BASE = process.env.QA_URL || 'http://127.0.0.1:4180/';
const root = process.cwd();
const profile = path.join(root, '.tmp-web-features-profile');

const appServer = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end('<!doctype html><html><head><meta charset="utf-8"><title>AI Tracker Web QA</title></head><body style="background:#0b1210;color:#e8f3ee;font-family:sans-serif;padding:24px"><h1 id="ai-tracker-ok">AI Tracker в iframe</h1></body></html>');
});
const denyServer = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "frame-ancestors 'none'" });
  res.end('<!doctype html><html><body><h1>Нельзя встраивать</h1></body></html>');
});
await new Promise((r) => appServer.listen(18322, '127.0.0.1', r));
await new Promise((r) => denyServer.listen(18323, '127.0.0.1', r));
const APP_URL = 'http://127.0.0.1:18322/';
const DENY_URL = 'http://127.0.0.1:18323/';
const bookmarkFile = path.join(root, '.tmp-web-bookmarks.html');
await fs.writeFile(
  bookmarkFile,
  '<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><p><DT><H3>Дизайн</H3><DL><p><DT><A HREF="https://example.org/web-bookmark" ADD_DATE="1710000000" TAGS="web">Веб-закладка QA</A></p></DL></DL>',
  'utf8',
);

const results = [];
const log = (name, ok, extra = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`);
};

await fs.rm(profile, { recursive: true, force: true });
let browser;
try {
  browser = await chromium.launchPersistentContext(profile, {
    executablePath: CHROME,
    headless: true,
    viewport: { width: 1440, height: 1000 },
    args: ['--no-first-run', '--no-default-browser-check'],
  });
  const page = browser.pages()[0] || (await browser.newPage());
  const consoleIssues = [];
  page.on('console', (msg) => {
    const text = msg.text();
    // The deliberately blocked test site (18323) logs its own expected frame-ancestors refusal.
    if (text.includes('127.0.0.1:18323')) return;
    if (msg.type() === 'error' && /content security policy|frame-ancestors|refused to (frame|connect|load|execute)|violates/i.test(text)) {
      consoleIssues.push(text.slice(0, 200));
    }
  });
  page.on('pageerror', (err) => consoleIssues.push(`pageerror: ${err.message}`));

  const csp = await (await fetch(BASE)).text();
  log('CSP allows http/https frames and keeps scripts self-only', /frame-src http: https:/.test(csp) && /script-src 'self'/.test(csp));

  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.overview-grid', { timeout: 30000 });
  await page.waitForTimeout(1200);

  const card = await page.evaluate(() => ({
    badge: document.querySelector('.external-badge')?.textContent?.trim() || '',
    platform: document.querySelector('.app')?.className || '',
    seedChip: Array.from(document.querySelectorAll('.app-chip-text strong')).map((el) => el.textContent),
  }));
  log('Web card renders in iframe mode with the legacy app migrated to chips', card.badge === 'iframe-режим' && card.platform.includes('platform-web') && card.seedChip.includes('Obsidian'), `badge=${card.badge} chips=${card.seedChip.join(',')}`);

  // Open a frameable app inside the iframe.
  await page.fill('input[aria-label="Название приложения"]', 'AI Tracker Web');
  await page.fill('input[aria-label="Ссылка на приложение"]', APP_URL);
  await page.click('.external-open-btn');
  await page.waitForSelector('iframe.embedded-view', { timeout: 6000 });
  await page.waitForTimeout(1500);
  const frame = page.frames().find((f) => f.url().startsWith(APP_URL));
  let frameText = '';
  try {
    frameText = (await frame?.textContent('#ai-tracker-ok', { timeout: 5000 })) || '';
  } catch {
    frameText = '';
  }
  const webState = await page.evaluate(() => ({
    hasIframe: !!document.querySelector('iframe.embedded-view'),
    hasWebview: !!document.querySelector('webview'),
    hint: document.querySelector('.embedded-webhint')?.textContent || '',
    sandbox: document.querySelector('iframe.embedded-view')?.getAttribute('sandbox') || '',
    active: Array.from(document.querySelectorAll('.app-chip.is-active .app-chip-text strong')).map((el) => el.textContent),
  }));
  await page.screenshot({ path: 'screenshots/web-embedded-app.png', fullPage: false });
  log('Web embeds the app as a sandboxed iframe and it actually renders', webState.hasIframe && !webState.hasWebview && frameText === 'AI Tracker в iframe' && webState.sandbox.includes('allow-scripts') && !webState.sandbox.includes('allow-top-navigation'), frameText);
  log('Web shows the fallback hint with an "open in tab" action', webState.hint.includes('откройте во вкладке'));

  // Switch to a site that forbids embedding: UI stays usable, chip switches.
  await page.fill('input[aria-label="Название приложения"]', 'Forbidden Frame');
  await page.fill('input[aria-label="Ссылка на приложение"]', DENY_URL);
  await page.click('.external-open-btn');
  await page.waitForTimeout(1800);
  const denied = await page.evaluate(() => ({
    active: Array.from(document.querySelectorAll('.app-chip.is-active .app-chip-text strong')).map((el) => el.textContent),
    iframeSrc: document.querySelector('iframe.embedded-view')?.getAttribute('src') || '',
    chips: document.querySelectorAll('.app-chip').length,
  }));
  log('A site with X-Frame-Options: DENY does not break the UI (switchable chips remain)', denied.active.includes('Forbidden Frame') && denied.iframeSrc === DENY_URL && denied.chips === 3, `chips=${denied.chips}`);

  // Switch back to the working app via chip click.
  await page.click('.app-chip:has-text("AI Tracker Web") .app-chip-main');
  await page.waitForTimeout(1400);
  const backFrame = page.frames().find((f) => f.url().startsWith(APP_URL));
  let backText = '';
  try {
    backText = (await backFrame?.textContent('#ai-tracker-ok', { timeout: 4000 })) || '';
  } catch {
    backText = '';
  }
  log('Clicking a connected app chip switches the embedded window', backText === 'AI Tracker в iframe', backText);

  // Collapse toggle hides form/chips but keeps the window.
  await page.click('.external-collapse-btn');
  await page.waitForTimeout(250);
  const collapsed = await page.evaluate(() => ({
    collapsed: !!document.querySelector('.external-card.is-collapsed'),
    form: !!document.querySelector('.external-form'),
    window: !!document.querySelector('.embedded-window'),
  }));
  log('"Свернуть" collapses the form while keeping the embedded window open', collapsed.collapsed && !collapsed.form && collapsed.window);
  await page.click('.external-collapse-btn');

  // Command palette: open, filter, run navigation.
  await page.keyboard.press('Control+K');
  await page.waitForSelector('.cmd-palette');
  await page.keyboard.type('аналитика');
  await page.waitForTimeout(200);
  const paletteTop = await page.evaluate(() => document.querySelector('.cmd-item strong')?.textContent || '');
  await page.screenshot({ path: 'screenshots/web-palette.png' });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(500);
  const nav = await page.evaluate(() => ({
    hash: window.location.hash,
    heading: document.querySelector('.page-heading h1')?.textContent || '',
    palette: !!document.querySelector('.cmd-palette'),
  }));
  log('Ctrl+K palette navigates to a section by keyboard', paletteTop === 'Аналитика' && nav.hash === '#/analytics' && nav.heading.startsWith('Аналитик') && !nav.palette, `${paletteTop} → ${nav.hash} / ${nav.heading}`);

  // Palette runs timer commands too. Open it with Ctrl+K, then fill the query through the real input
  // (fill avoids losing the first keystroke if the portal focuses a tick later) and confirm a match.
  const openPalette = async (query) => {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (!(await page.evaluate(() => !!document.querySelector('.cmd-palette')))) {
        await page.keyboard.press('Control+K');
      }
      await page.waitForSelector('.cmd-palette', { timeout: 4000 });
      const input = page.locator('.cmd-palette input').first();
      await input.click();
      await input.fill(query);
      await page.waitForTimeout(220);
      const top = await page.evaluate(() => document.querySelector('.cmd-item strong')?.textContent || '');
      if (top) return top;
      await page.keyboard.press('Escape');
      await page.waitForTimeout(200);
    }
    return '';
  };
  const startLabel = await openPalette('запустить таймер');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
  const readRuntime = () =>
    page.evaluate(
      () =>
        new Promise((resolve) => {
          const req = indexedDB.open('focusdeck', 1);
          req.onerror = () => resolve(null);
          req.onsuccess = () => {
            try {
              const db = req.result;
              const get = db.transaction('kv', 'readonly').objectStore('kv').get('runtime');
              get.onsuccess = () => resolve(get.result?.timer?.running === true);
              get.onerror = () => resolve(null);
            } catch {
              resolve(null);
            }
          };
        }),
    );
  const runningAfterStart = await readRuntime();
  log('Palette command starts the timer', startLabel === 'Запустить таймер' && runningAfterStart === true, `${startLabel} → ${runningAfterStart}`);
  const pauseLabel = await openPalette('пауза таймера');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
  const runningAfterPause = await readRuntime();
  log('Palette command pauses the timer', pauseLabel === 'Пауза таймера' && runningAfterPause === false, `${pauseLabel} → ${runningAfterPause}`);

  // Bookmarks import + persistence after reload.
  await page.evaluate(() => {
    window.location.hash = '#/links';
  });
  await page.waitForSelector('.bookmark-import-btn');
  await page.setInputFiles('.bookmark-import-input', bookmarkFile);
  await page.waitForTimeout(900);
  const imported = await page.evaluate(() => ({
    found: Array.from(document.querySelectorAll('.link-title')).some((el) => (el.textContent || '').includes('Веб-закладка QA')),
    count: document.querySelectorAll('.link-row').length,
  }));
  log('Bookmarks HTML import adds a link in the web version', imported.found, `rows=${imported.count}`);
  await page.screenshot({ path: 'screenshots/web-links-import.png' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.link-row', { timeout: 20000 });
  await page.waitForTimeout(900);
  const persisted = await page.evaluate(() => Array.from(document.querySelectorAll('.link-title')).some((el) => (el.textContent || '').includes('Веб-закладка QA')));
  log('Imported bookmark survives a reload (stored locally)', persisted);

  // 1.2.x additions: three new background atmospheres and the timer "Быстрый старт".
  await page.evaluate(() => {
    window.location.hash = '';
  });
  await page.waitForSelector('.overview-grid .ov-card', { timeout: 15000 });
  await page.waitForTimeout(700);
  const soundLabels = await page.evaluate(() => Array.from(document.querySelectorAll('.sound-option')).map((el) => (el.textContent || '').trim()));
  await page.click('.sound-option.sound-ocean');
  await page.waitForTimeout(350);
  const oceanState = await page.evaluate(() => ({
    active: (document.querySelector('.sound-option.is-active')?.textContent || '').trim(),
    state: document.querySelector('.sound-state')?.textContent || '',
  }));
  await page.click('.sound-option.sound-fire');
  await page.waitForTimeout(350);
  const fireState = await page.evaluate(() => ({
    active: (document.querySelector('.sound-option.is-active')?.textContent || '').trim(),
    state: document.querySelector('.sound-state')?.textContent || '',
  }));
  log(
    'Sound card offers six atmospheres including Костёр / Ветер / Океан and switches between them',
    ['Тишина', 'Дождь', 'Розовый шум', 'Костёр', 'Ветер', 'Океан'].every((l) => soundLabels.includes(l)) &&
      oceanState.active === 'Океан' &&
      oceanState.state.includes('волн') &&
      fireState.active === 'Костёр' &&
      fireState.state.includes('огня'),
    `options=${soundLabels.join(' / ')} state="${fireState.state}"`,
  );

  const timerBefore = await page.evaluate(() => ({
    quick: !!document.querySelector('.btn-quick-start'),
    pause: !!document.querySelector('.btn-timer.is-pause'),
  }));
  if (timerBefore.quick) await page.click('.btn-quick-start');
  await page.waitForTimeout(500);
  const timerAfter = await page.evaluate(() => ({
    quick: !!document.querySelector('.btn-quick-start'),
    pause: !!document.querySelector('.btn-timer.is-pause'),
    label: (document.querySelector('.btn-timer')?.textContent || '').trim(),
  }));
  const runningAfterQuick = await readRuntime();
  if (timerAfter.pause) await page.click('.btn-timer.is-pause');
  await page.waitForTimeout(350);
  const runningAfterQuickPause = await readRuntime();
  log(
    '"Быстрый старт" starts focus in one click from the timer card and the same button pauses it',
    timerBefore.quick && !timerBefore.pause && !timerAfter.quick && timerAfter.pause && runningAfterQuick === true && runningAfterQuickPause === false,
    `quick=${timerBefore.quick}→pauseBtn="${timerAfter.label}"→running=${runningAfterQuick}→paused=${runningAfterQuickPause === false}`,
  );

  log('No CSP violations or page errors caused by the new features', consoleIssues.length === 0, consoleIssues.slice(0, 2).join(' || '));
  await browser.close().catch(() => {});
} catch (err) {
  console.error('Web features check error:', err.message);
  results.push({ name: 'web features run', ok: false });
  await browser?.close?.().catch(() => {});
} finally {
  appServer.close();
  denyServer.close();
  await new Promise((r) => setTimeout(r, 400));
  await fs.rm(profile, { recursive: true, force: true }).catch(() => {});
  await fs.rm(bookmarkFile, { force: true }).catch(() => {});
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
