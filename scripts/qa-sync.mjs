// End-to-end two-device sync check against the public preview build.
// Usage: QA_URL=http://127.0.0.1:4180/ node scripts/qa-sync.mjs
import { chromium } from 'playwright-core';

const CHROME = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const BASE = process.env.QA_URL || 'http://127.0.0.1:4180/';

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const results = [];
const log = (name, ok, extra = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`);
};

async function waitSynced(page, label, timeout = 35000) {
  await page.waitForSelector('.sync-pill.sync-synced', { timeout }).catch(() => {});
  const ok = await page.locator('.sync-pill.sync-synced').count();
  if (!ok) {
    const cls = await page.locator('.sync-pill').first().getAttribute('class').catch(() => '?');
    const text = await page.locator('.sync-pill').first().innerText().catch(() => '?');
    console.log(`  [${label}] sync pill state: ${cls} / ${text}`);
  }
  return ok > 0;
}

async function newDevice(label) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 980 }, locale: 'ru-RU', timezoneId: 'Europe/Moscow' });
  const page = await context.newPage();
  page.on('pageerror', (err) => console.log(`  [${label}] pageerror: ${err.message}`));
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.overview-grid', { timeout: 25000 });
  return { context, page };
}

async function go(page, route) {
  await page.evaluate((r) => {
    window.location.hash = `#/${r}`;
  }, route);
  await page.waitForTimeout(500);
}

async function addLink(page, url, title) {
  await go(page, 'links');
  await page.click('.toolbar-actions .btn-primary');
  await page.waitForSelector('.modal');
  await page.fill('input[placeholder="https://example.com/interesting-page"]', url);
  await page.fill('input[placeholder="О чём эта ссылка?"]', title);
  await page.waitForTimeout(150);
  await page.click('.modal-footer .btn-primary');
  await page.waitForSelector('.modal', { state: 'detached', timeout: 8000 });
}

async function linkRowFor(page, title) {
  await go(page, 'links');
  const row = page.locator('.link-row', { hasText: title }).first();
  await row.waitFor({ timeout: 12000 });
  return row;
}

const suffix = Date.now().toString(36).slice(-5).toUpperCase();
const linkTitle = `Sync test ${suffix}`;
const offlineTitle = `Offline test ${suffix}`;

// ---------------------------------------------------------------- device A
const A = await newDevice('A');
const syncedA0 = await waitSynced(A.page, 'A', 40000);
log('A: initial workspace connects and syncs', syncedA0);
const code = (await A.page.locator('.app-sidebar-desktop .sidebar-sync-code').innerText()).trim();
log('A: workspace code is shown', /^[0-9A-Z]{4}(-[0-9A-Z]{4}){5}$/.test(code), code);

await addLink(A.page, 'https://example.com/sync-check', linkTitle);
const syncedA1 = await waitSynced(A.page, 'A after add');
log('A: link added and republished', syncedA1);

// ---------------------------------------------------------------- device B
const B = await newDevice('B');
const syncedB0 = await waitSynced(B.page, 'B before join', 40000);
log('B: gets its own workspace first', syncedB0);
const codeB = (await B.page.locator('.app-sidebar-desktop .sidebar-sync-code').innerText()).trim();
log('B: has a different code before pairing', codeB !== code);

await B.page.click('.app-sidebar-desktop .sidebar-sync-btn');
await B.page.waitForSelector('.sync-modal');
await B.page.fill('.sync-join .mono-input', code);
await B.page.click('.sync-join .btn-amber');
await B.page.waitForSelector('.sync-modal', { state: 'detached', timeout: 8000 });
const syncedB1 = await waitSynced(B.page, 'B after join', 45000);
log('B: joined workspace and synced', syncedB1);
const codeB2 = (await B.page.locator('.app-sidebar-desktop .sidebar-sync-code').innerText()).trim();
log('B: code switched to A workspace', codeB2 === code, codeB2);

// B should receive A's link
const rowB = await linkRowFor(B.page, linkTitle).catch(() => null);
log('B: receives link created on A', !!rowB);

// ---------------------------------------------------------------- concurrent edit
// A starts editing progress (not saved yet)
const rowA = await linkRowFor(A.page, linkTitle);
await rowA.locator('.link-title').click();
await A.page.waitForSelector('.modal');
await A.page.locator('.modal input[type="range"]').evaluate((el) => {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  setter.call(el, '80');
  el.dispatchEvent(new Event('input', { bubbles: true }));
});
// meanwhile B changes status to done immediately
const statusSel = rowB.locator('.status-select');
await statusSel.selectOption('done');
// now A saves
await A.page.click('.modal-footer .btn-primary');
await A.page.waitForSelector('.modal', { state: 'detached', timeout: 8000 });

await A.page.waitForTimeout(2500);
// verify B sees status done and progress 80; A sees status done
const bRow = await linkRowFor(B.page, linkTitle);
const bStatus = await bRow.locator('.status-select').inputValue();
const bProgress = (await bRow.locator('.link-progress-head strong').innerText()).trim();
log('B: keeps its concurrent status change (done)', bStatus === 'done', bStatus);
log('B: receives concurrent progress edit from A (80%)', bProgress === '80%', bProgress);

let aStatus = '';
for (let i = 0; i < 12; i++) {
  const r = await linkRowFor(A.page, linkTitle);
  aStatus = await r.locator('.status-select').inputValue();
  if (aStatus === 'done') break;
  await A.page.waitForTimeout(700);
}
const aRow = await linkRowFor(A.page, linkTitle);
const aProgress = (await aRow.locator('.link-progress-head strong').innerText()).trim();
log('A: receives concurrent status change from B (done)', aStatus === 'done', aStatus);
log('A: keeps its own progress edit (80%)', aProgress === '80%', aProgress);
await A.page.screenshot({ path: 'screenshots/sync-A-after-merge.png' });
await B.page.screenshot({ path: 'screenshots/sync-B-after-merge.png' });

// ---------------------------------------------------------------- offline edit on B
console.log('  going offline on B…');
await B.context.setOffline(true);
await B.page.waitForTimeout(600);
await addLink(B.page, 'https://example.com/offline-check', offlineTitle).catch((err) => console.log('  offline add error: ' + err.message));
await B.page.waitForTimeout(1200);
const aHasBefore = await (async () => {
  await go(A.page, 'links');
  return (await A.page.locator('.link-row', { hasText: offlineTitle }).count()) > 0;
})();
log('A: does not see offline link while B is offline', !aHasBefore);

console.log('  bringing B back online…');
await B.context.setOffline(false);
// Nudge reconnect if the transport takes long to notice.
const syncedB2 = await waitSynced(B.page, 'B back online', 45000);
log('B: reconnects and syncs after offline edits', syncedB2);

let aSeesOffline = false;
for (let i = 0; i < 25; i++) {
  await go(A.page, 'links');
  if ((await A.page.locator('.link-row', { hasText: offlineTitle }).count()) > 0) {
    aSeesOffline = true;
    break;
  }
  await A.page.waitForTimeout(800);
}
log('A: receives offline link after B reconnects', aSeesOffline);

// ---------------------------------------------------------------- persistence after reload
await B.page.reload({ waitUntil: 'domcontentloaded' });
await B.page.waitForSelector('.app', { timeout: 25000 });
await B.page.waitForTimeout(900);
const bRowAfter = await linkRowFor(B.page, offlineTitle).catch(() => null);
log('B: data persists in IndexedDB after reload', !!bRowAfter);

// ---------------------------------------------------------------- delete propagation
const delRow = await linkRowFor(B.page, offlineTitle);
await delRow.locator('.icon-btn-danger').click();
await B.page.waitForSelector('.modal');
await B.page.click('.modal .btn-danger');
await B.page.waitForSelector('.modal', { state: 'detached', timeout: 8000 });
let aRemoved = false;
for (let i = 0; i < 25; i++) {
  await go(A.page, 'links');
  if ((await A.page.locator('.link-row', { hasText: offlineTitle }).count()) === 0) {
    aRemoved = true;
    break;
  }
  await A.page.waitForTimeout(800);
}
log('A: receives deletion (tombstone) from B', aRemoved);

await A.context.close();
await B.context.close();
await browser.close();

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
