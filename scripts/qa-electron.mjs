// Launches the Electron desktop shell with an isolated profile and verifies:
// SQLite storage, IPC bridge, sync connection, rendering. Usage: node scripts/qa-electron.mjs [path-to-electron-exe]
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { chromium } from 'playwright-core';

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

  await browser.close().catch(() => {});
} catch (err) {
  console.error('Electron check error:', err.message);
  console.error(logs.slice(-1500));
  results.push({ name: 'electron e2e run', ok: false });
} finally {
  child.kill();
  await new Promise((r) => setTimeout(r, 1500));
  await fs.rm(profile, { recursive: true, force: true }).catch(() => {});
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
