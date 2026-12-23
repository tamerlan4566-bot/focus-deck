// Desktop <-> deployed web pairing check over the public GitHub Pages link.
// Usage: node scripts/qa-public.mjs
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';

const CHROME = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PUBLIC_URL = 'https://tamerlan4566-bot.github.io/focus-deck/';
const root = process.cwd();
const exe = path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
const profile = path.join(root, '.tmp-electron-public-profile');
const port = 9334;

const results = [];
const log = (name, ok, extra = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`);
};

// ------------------------------------------------------------ public web smoke
const browser = await chromium.launch({ executablePath: CHROME, headless: true });
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 980 }, locale: 'ru-RU', timezoneId: 'Europe/Moscow' });
  const page = await ctx.newPage();
  const errors = [];
  const failed = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/MQTT|WebSocket|AudioContext/i.test(m.text())) errors.push(m.text());
  });
  page.on('requestfailed', (r) => {
    if (!/broker\.hivemq|allorigins|corsproxy/i.test(r.url())) failed.push(r.url());
  });
  const res = await page.goto(PUBLIC_URL, { waitUntil: 'domcontentloaded', timeout: 45000 });
  log('Public page responds 200', res?.status() === 200, `${res?.status()}`);
  await page.waitForSelector('.overview-grid', { timeout: 30000 });
  log('Public web app renders the overview', true);
  await page.waitForSelector('.sync-pill.sync-synced', { timeout: 40000 }).catch(() => {});
  const synced = (await page.locator('.sync-pill.sync-synced').count()) > 0;
  log('Public web app syncs over WSS from GitHub Pages', synced);
  await page.waitForTimeout(2600); // let the service worker install + activate
  const sw = await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    return { supported: 'serviceWorker' in navigator, scope: reg?.scope || null, active: !!reg?.active };
  });
  log('Service worker registered for offline use', sw.active || !!sw.scope, JSON.stringify(sw));
  const manifestOk = await page.evaluate(async () => {
    const r = await fetch('./manifest.webmanifest');
    const j = await r.json();
    return r.ok && j.name?.includes('Focus Deck');
  });
  log('Web manifest loads', manifestOk);
  log('No page errors / failed requests on public URL', errors.length === 0 && failed.length === 0, [...errors, ...failed].slice(0, 3).join(' | '));
  await page.screenshot({ path: 'screenshots/public-overview.png' });

  // Offline reload through the service worker
  await ctx.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' }).catch((e) => console.log('  offline reload:', e.message.split('\n')[0]));
  const offlineOk = await page.waitForSelector('.overview-grid', { timeout: 15000 }).then(() => true).catch(() => false);
  log('App shell still opens offline (service worker cache)', offlineOk);
  await ctx.setOffline(false);
  await ctx.close();
}

// --------------------------------------------------- Electron + public web pair
await fs.rm(profile, { recursive: true, force: true });
await fs.mkdir(profile, { recursive: true });
const child = spawn(exe, ['.', `--remote-debugging-port=${port}`, '--no-sandbox'], {
  cwd: root,
  env: { ...process.env, FD_USER_DATA: profile },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let desktopLogs = '';
child.stdout.on('data', (d) => (desktopLogs += d.toString()));
child.stderr.on('data', (d) => (desktopLogs += d.toString()));

try {
  let ver = null;
  for (let i = 0; i < 60 && !ver; i++) {
    try {
      ver = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  if (!ver) throw new Error('Electron DevTools endpoint did not start');
  const ed = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const dPage = ed.contexts()[0].pages().find((p) => p.url().includes('index.html')) || ed.contexts()[0].pages()[0];
  await dPage.waitForSelector('.overview-grid', { timeout: 30000 });
  await dPage.waitForSelector('.sync-pill.sync-synced', { timeout: 40000 });
  const code = (await dPage.locator('.app-sidebar-desktop .sidebar-sync-code').innerText()).trim();
  log('Desktop app got its workspace code', /^[0-9A-Z]{4}(-[0-9A-Z]{4}){5}$/.test(code), code);

  // Desktop adds a link
  await dPage.evaluate(() => { window.location.hash = '#/links'; });
  await dPage.waitForTimeout(600);
  await dPage.click('.toolbar-actions .btn-primary');
  await dPage.waitForSelector('.modal');
  await dPage.fill('input[placeholder="https://example.com/interesting-page"]', 'https://example.com/from-desktop');
  await dPage.fill('input[placeholder="О чём эта ссылка?"]', 'Привет из десктопа');
  await dPage.click('.modal-footer .btn-primary');
  await dPage.waitForSelector('.modal', { state: 'detached', timeout: 8000 });
  await dPage.waitForSelector('.sync-pill.sync-synced', { timeout: 15000 }).catch(() => {});

  // Open the public site with the pairing hash in a fresh browser (phone-like) context
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ru-RU', timezoneId: 'Europe/Moscow' });
  const wPage = await ctx.newPage();
  await wPage.goto(`${PUBLIC_URL}#pair=${encodeURIComponent(code)}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await wPage.waitForSelector('.overview-grid', { timeout: 30000 });
  const pairedCode = (await wPage.evaluate(async () => {
    const req = indexedDB.open('focusdeck');
    return await new Promise((resolve) => {
      req.onerror = () => resolve('idb-error');
      req.onsuccess = () => {
        const db = req.result;
        const names = Array.from(db.objectStoreNames);
        if (!names.length) return resolve('no-stores:' + names.join(','));
        const tx = db.transaction(names[0], 'readonly');
        const store = tx.objectStore(names[0]);
        const all = store.getAll();
        all.onsuccess = () => {
          const rec = (all.result || []).find((r) => r && r.workspaceCode);
          resolve(rec ? rec.workspaceCode : 'no-record:' + JSON.stringify(all.result).slice(0, 200));
        };
        all.onerror = () => resolve('getall-error');
      };
    });
  }).catch((e) => 'eval-error:' + e.message));
  log('Web opened by #pair link stores the desktop workspace code', String(pairedCode).replace(/\s/g, '') === code.replace(/-/g, '') || pairedCode === code, String(pairedCode));
  await wPage.waitForSelector('.sync-pill.sync-synced', { timeout: 45000 }).catch(() => {});
  const wSynced = (await wPage.locator('.sync-pill.sync-synced').count()) > 0;
  log('Web paired over the public link and synced', wSynced);

  // verify web received desktop's link and seed data
  let gotFromDesktop = false;
  for (let i = 0; i < 20; i++) {
    await wPage.evaluate(() => { window.location.hash = '#/links'; });
    await wPage.waitForTimeout(500);
    const rows = await wPage.locator('.link-row').count();
    const has = await wPage.locator('.link-row', { hasText: 'Привет из десктопа' }).count();
    if (has > 0 && rows >= 8) {
      gotFromDesktop = true;
      break;
    }
    await wPage.waitForTimeout(700);
  }
  log('Web receives link created on desktop + full seeded workspace', gotFromDesktop);

  // Web checks a plan task / adds a find, desktop should receive it
  await wPage.evaluate(() => { window.location.hash = '#/finds'; });
  await wPage.waitForTimeout(700);
  await wPage.click('.finds-toolbar .btn-amber');
  await wPage.waitForSelector('.modal');
  await wPage.fill('.modal input[placeholder="https://example.com/article"]', 'https://example.com/from-web');
  await wPage.fill('.modal input[placeholder="Короткое имя находки"]', 'Ответ из веба');
  await wPage.fill('.modal textarea', 'Находка, созданная в веб-версии по публичной ссылке.');
  await wPage.waitForTimeout(200);
  await wPage.click('.modal-footer .btn-amber');
  await wPage.waitForSelector('.modal', { state: 'detached', timeout: 8000 });

  let gotFromWeb = false;
  for (let i = 0; i < 25; i++) {
    await dPage.evaluate(() => { window.location.hash = '#/finds'; });
    await dPage.waitForTimeout(500);
    const has = await dPage.locator('.find-card', { hasText: 'Находка, созданная в веб-версии' }).count();
    if (has > 0) {
      gotFromWeb = true;
      break;
    }
    await dPage.waitForTimeout(700);
  }
  log('Desktop receives find created in the paired public web app', gotFromWeb);
  await dPage.screenshot({ path: 'screenshots/desktop-paired-with-web.png' });
  await wPage.screenshot({ path: 'screenshots/public-mobile-paired.png' });

  await ctx.close();
  await ed.close().catch(() => {});
} catch (err) {
  console.error('Public pairing check error:', err.message);
  console.error(desktopLogs.slice(-1200));
  results.push({ name: 'public pairing run', ok: false });
} finally {
  child.kill();
  await new Promise((r) => setTimeout(r, 1200));
  await fs.rm(profile, { recursive: true, force: true }).catch(() => {});
  await browser.close();
}

const failedChecks = results.filter((r) => !r.ok);
console.log(`\n${results.length - failedChecks.length}/${results.length} checks passed`);
process.exit(failedChecks.length ? 1 : 0);
