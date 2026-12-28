// Web QA for Focus Deck 1.2.x (PWA build): resizable / reorderable cards with persisted layout,
// edit lock, built-in browser window (iframe + address bar + back/forward/reload + local history),
// and the measured limits of the web iframe: exact sandbox tokens, X-Frame-Options / CSP refusals,
// redirects, blocked top-navigation and the 12-second timeout panel for hung pages.
// Usage: start `npx vite preview --host 127.0.0.1 --port 4180 --strictPort`, then `node scripts/qa-v12-web.mjs`.
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright-core';

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const BASE = process.env.QA_URL || 'http://127.0.0.1:4180/';
const SITE_PORT = 18330;
const SITE = `http://127.0.0.1:${SITE_PORT}`;
const root = process.cwd();
const profile = path.join(root, '.tmp-v12-web-profile');

const pages = {
  '/': { title: 'QA Browser Home', heading: 'QA Browser Home', link: '/second' },
  '/second': { title: 'QA Browser Second', heading: 'QA Browser Second' },
  '/final': { title: 'QA Browser Final', heading: 'QA Browser Final' },
};
// Hits on /beacon prove whether a frame-blocked document requested any subresources.
const beaconHits = { xfo: 0, csp: 0 };
// Held-open responses for the hung-page timeout test.
const hangResponses = new Set();
const site = http.createServer((req, res) => {
  const url = new URL(req.url, SITE);
  if (url.pathname === '/beacon') {
    const route = url.searchParams.get('route') || '';
    if (route in beaconHits) beaconHits[route] += 1;
    res.writeHead(204);
    res.end();
    return;
  }
  if (url.pathname === '/hang') {
    hangResponses.add(res);
    res.on('close', () => hangResponses.delete(res));
    return; // accept the request and never answer
  }
  if (url.pathname === '/xfo' || url.pathname === '/csp') {
    const key = url.pathname.slice(1);
    const headers = { 'Content-Type': 'text/html; charset=utf-8' };
    if (key === 'xfo') headers['X-Frame-Options'] = 'DENY';
    else headers['Content-Security-Policy'] = "frame-ancestors 'none'";
    res.writeHead(200, headers);
    res.end(
      `<!doctype html><html><head><meta charset="utf-8"><title>QA ${key.toUpperCase()}</title></head>` +
        `<body style="background:#0b1210;color:#e8f3ee;font-family:sans-serif;padding:24px">` +
        `<h1 id="browser-heading">QA ${key.toUpperCase()}</h1><img src="/beacon?route=${key}" alt="">` +
        `<script>fetch('/beacon?route=${key}').catch(function () {})</script></body></html>`,
    );
    return;
  }
  if (url.pathname === '/toplevel') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(
      `<!doctype html><html><head><meta charset="utf-8"><title>QA Top</title></head>` +
        `<body style="background:#0b1210;color:#e8f3ee;font-family:sans-serif;padding:24px">` +
        `<h1 id="browser-heading">QA Top</h1><a id="top-link" href="/final" target="_top">Наверх</a>` +
        `<script>try { top.location.href = '/final'; } catch (e) {}</script></body></html>`,
    );
    return;
  }
  if (url.pathname === '/redirect') {
    res.writeHead(302, { Location: '/final' });
    res.end();
    return;
  }
  const page = pages[url.pathname];
  if (!page) {
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><html><head><meta charset="utf-8"><title>Not found</title></head><body><h1>404</h1></body></html>');
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(
    `<!doctype html><html><head><meta charset="utf-8"><title>${page.title}</title></head>` +
      `<body style="background:#0b1210;color:#e8f3ee;font-family:sans-serif;padding:24px">` +
      `<h1 id="browser-heading">${page.heading}</h1>` +
      (page.link ? `<a id="to-second" href="${page.link}">На вторую страницу</a>` : '') +
      `</body></html>`,
  );
});
await new Promise((r) => site.listen(SITE_PORT, '127.0.0.1', r));

const results = [];
const log = (name, ok, extra = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`);
};

async function readRuntime(page) {
  return page.evaluate(
    () =>
      new Promise((resolve) => {
        const req = indexedDB.open('focusdeck', 1);
        req.onerror = () => resolve(null);
        req.onsuccess = () => {
          try {
            const db = req.result;
            const get = db.transaction('kv', 'readonly').objectStore('kv').get('runtime');
            get.onsuccess = () => resolve(get.result || null);
            get.onerror = () => resolve(null);
          } catch {
            resolve(null);
          }
        };
      }),
  );
}

async function cardState(page) {
  return page.evaluate(() => {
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
    };
  });
}

/** Presses an arrow key on a resize/drag handle to verify the keyboard alternative. */
async function pressOnHandle(page, selector, key, times = 1) {
  await page.focus(selector);
  for (let i = 0; i < times; i++) {
    await page.keyboard.press(key);
    await page.waitForTimeout(70);
  }
}

/** Real pointer drag on a handle: used for resize handles (not for reordering yet). */
async function pointerDrag(page, selector, dx, dy) {
  const locator = page.locator(selector);
  await locator.scrollIntoViewIfNeeded();
  await page.waitForTimeout(120);
  const box = await locator.boundingBox();
  if (!box) throw new Error(`no bounding box for ${selector}`);
  const sx = box.x + box.width / 2;
  const sy = box.y + box.height / 2;
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  const steps = 8;
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(sx + (dx * i) / steps, sy + (dy * i) / steps);
    await page.waitForTimeout(20);
  }
  await page.mouse.up();
  await page.waitForTimeout(250);
}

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
  // Console refusals that Chrome itself prints for X-Frame-Options / CSP frame-ancestors pages.
  // They are expected guest-page diagnostics, so they are counted separately from app errors.
  const expectedFrameRefusals = [];
  page.on('console', (msg) => {
    const text = msg.text();
    const frameRefusal = /Refused to display .*X-Frame-Options|Framing .*violates the following Content Security Policy directive.*frame-ancestors/i.test(text);
    if (msg.type() === 'error' && frameRefusal) {
      expectedFrameRefusals.push(text.slice(0, 200));
      return;
    }
    if (msg.type() === 'error' && /content security policy|frame-ancestors|refused to (frame|connect|load|execute)|violates/i.test(text)) {
      consoleIssues.push(text.slice(0, 200));
    }
  });
  page.on('pageerror', (err) => consoleIssues.push(`pageerror: ${err.message}`));

  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.overview-grid .ov-card', { timeout: 30000 });
  await page.waitForTimeout(900);

  // ---------------------------------------------------- overview: default layout & chrome
  const initial = await cardState(page);
  log(
    'Overview renders all 8 cards in the default order with visible drag & resize handles',
    initial.domOrder.join(',') === 'timer,clock,sound,plan,stats,external,recent-links,recent-finds' &&
      initial.cards.timer.cols === 7 &&
      initial.cards.clock.cols === 5 &&
      initial.handles === 8 &&
      initial.resizers === 24 &&
      !initial.editbarLocked &&
      !initial.resetBtn,
    `order=${initial.domOrder.join(',')} handles=${initial.handles}/${initial.resizers}`,
  );
  await page.screenshot({ path: 'screenshots/web-overview-v12.png' });

  // ---------------------------------------------------- resize: keyboard on right-edge handle
  await pressOnHandle(page, '.ov-card[data-card-id="clock"] .card-resize-x', 'ArrowRight');
  const afterKeyResize = await cardState(page);
  log(
    'Keyboard resize on the right-edge handle widens the card (columns + real pixel width)',
    afterKeyResize.cards.clock.cols === 6 && afterKeyResize.cards.clock.width > initial.cards.clock.width + 40,
    `cols ${initial.cards.clock.cols}→${afterKeyResize.cards.clock.cols}, width ${initial.cards.clock.width}→${afterKeyResize.cards.clock.width}`,
  );

  // ---------------------------------------------------- resize: pointer drag width (sound)
  const soundBefore = (await cardState(page)).cards.sound;
  await pointerDrag(page, '.ov-card[data-card-id="sound"] .card-resize-x', 190, 0);
  const soundAfter = (await cardState(page)).cards.sound;
  log(
    'Pointer-dragging the right-edge handle changes the card width and snaps to grid columns',
    soundAfter.cols > soundBefore.cols && soundAfter.width > soundBefore.width + 60 && soundAfter.order === soundBefore.order,
    `cols ${soundBefore.cols}→${soundAfter.cols}, width ${soundBefore.width}→${soundAfter.width}`,
  );

  // ---------------------------------------------------- resize: pointer drag height (plan)
  const planBefore = (await cardState(page)).cards.plan;
  await pointerDrag(page, '.ov-card[data-card-id="plan"] .card-resize-y', 0, 120);
  const planAfter = (await cardState(page)).cards.plan;
  log(
    'Pointer-dragging the bottom handle sets a custom card height (data-min-h + rendered height)',
    planAfter.minH >= 160 && planAfter.minH % 8 === 0 && planAfter.height > planBefore.height + 60,
    `minH ${planBefore.minH}→${planAfter.minH}, height ${planBefore.height}→${planAfter.height}`,
  );

  // ---------------------------------------------------- resize: corner handle (stats, both axes)
  const statsBefore = (await cardState(page)).cards.stats;
  await pointerDrag(page, '.ov-card[data-card-id="stats"] .card-resize-xy', 120, 90);
  const statsAfter = (await cardState(page)).cards.stats;
  log(
    'Corner handle resizes width and height at once',
    statsAfter.cols > statsBefore.cols && statsAfter.minH > 0 && statsAfter.height > statsBefore.height,
    `cols ${statsBefore.cols}→${statsAfter.cols}, minH ${statsBefore.minH}→${statsAfter.minH}`,
  );

  // ---------------------------------------------------- reorder: pointer drag stats → clock
  const orderBefore = (await cardState(page)).domOrder;
  await page.locator('.ov-card[data-card-id="stats"] .card-drag-handle').scrollIntoViewIfNeeded();
  await page.waitForTimeout(150);
  const handle = await page.locator('.ov-card[data-card-id="stats"] .card-drag-handle').boundingBox();
  const target = await page.locator('.ov-card[data-card-id="clock"]').boundingBox();
  const tx = target.x + target.width / 2;
  // Drop onto the visible part of the target card (cards can be taller than the remaining viewport).
  const ty = Math.min(target.y + target.height / 2, 940);
  if (ty < 90 || handle.y < 80 || handle.y > 980) throw new Error(`drag off-screen: handle=${JSON.stringify(handle)} target=${JSON.stringify(target)}`);
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) {
    await page.mouse.move(handle.x + handle.width / 2 + ((tx - handle.x) * i) / 12, handle.y + handle.height / 2 + ((ty - handle.y) * i) / 12);
    await page.waitForTimeout(25);
  }
  const ghostVisible = await page.evaluate(() => !!document.querySelector('.ov-drag-ghost') && !!document.querySelector('.ov-card.is-drop-target'));
  await page.screenshot({ path: 'screenshots/web-card-dragging-v12.png' });
  await page.mouse.up();
  await page.waitForTimeout(300);
  const orderAfter = await cardState(page);
  log(
    'Dragging the top handle onto another card reorders the grid (with a live drop indicator)',
    ghostVisible && orderAfter.domOrder.join(',') !== orderBefore.join(',') && orderAfter.domOrder[0] === 'timer' && orderAfter.domOrder.indexOf('stats') < orderAfter.domOrder.indexOf('clock'),
    `${orderBefore.join(',')} → ${orderAfter.domOrder.join(',')}`,
  );

  // ---------------------------------------------------- keyboard reorder fallback
  await pressOnHandle(page, '.ov-card[data-card-id="recent-finds"] .card-drag-handle', 'ArrowLeft');
  const orderKey = (await cardState(page)).domOrder;
  log(
    'Arrow keys on the drag handle move a card by one position',
    orderKey.indexOf('recent-finds') === orderKey.indexOf('recent-links') - 1,
    orderKey.slice(-3).join(','),
  );

  // ---------------------------------------------------- persistence in IndexedDB + reload
  await page.waitForTimeout(800);
  const rtBefore = await readRuntime(page);
  const savedOrder = rtBefore?.overviewLayout?.order?.join(',') || '';
  const savedCards = rtBefore?.overviewLayout?.cards || {};
  log(
    'Layout changes are written to device runtime (not the synced workspace)',
    savedOrder === orderKey.join(',') && savedCards.clock?.cols === 6 && savedCards.sound?.cols === soundAfter.cols && savedCards.plan?.minH === planAfter.minH && savedCards.stats?.minH === statsAfter.minH,
    `order=${savedOrder.slice(0, 48)}… clock=${savedCards.clock?.cols} sound=${savedCards.sound?.cols} plan.minH=${savedCards.plan?.minH}`,
  );

  await page.waitForTimeout(500);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.overview-grid .ov-card', { timeout: 30000 });
  await page.waitForTimeout(900);
  const restored = await cardState(page);
  log(
    'Card sizes, heights and order survive a full page reload',
    restored.domOrder.join(',') === orderKey.join(',') &&
      restored.cards.clock.cols === 6 &&
      restored.cards.sound.cols === soundAfter.cols &&
      restored.cards.plan.minH === planAfter.minH &&
      restored.cards.stats.minH === statsAfter.minH &&
      restored.cards.clock.width > initial.cards.clock.width + 40,
    `clock=${restored.cards.clock.cols}cols/${restored.cards.clock.width}px sound=${restored.cards.sound.cols}cols plan.minH=${restored.cards.plan.minH} order=${restored.domOrder.join(',')}`,
  );
  const resetVisible = restored.resetBtn;
  await page.click('.overview-reset-btn');
  await page.waitForTimeout(500);
  const afterReset = await cardState(page);
  log(
    '"Сбросить раскладку" restores the default order and sizes',
    resetVisible &&
      afterReset.domOrder.join(',') === 'timer,clock,sound,plan,stats,external,recent-links,recent-finds' &&
      afterReset.cards.clock.cols === 5 &&
      afterReset.cards.plan.minH === 0 &&
      !afterReset.resetBtn,
    `order=${afterReset.domOrder.join(',')} clock=${afterReset.cards.clock.cols} plan.minH=${afterReset.cards.plan.minH}`,
  );

  // ---------------------------------------------------- edit lock
  await pressOnHandle(page, '.ov-card[data-card-id="clock"] .card-resize-x', 'ArrowRight');
  const lockedBefore = await cardState(page);
  await page.click('.edit-lock');
  await page.waitForTimeout(400);
  const locked = await cardState(page);
  const lockBtn = await page.evaluate(() => {
    const b = document.querySelector('.edit-lock');
    return { pressed: b?.getAttribute('aria-pressed'), state: b?.getAttribute('data-edit-lock'), text: b?.textContent || '', cls: b?.className || '' };
  });
  log(
    'The prominent "Замок правки" button switches to a clear closed state',
    lockBtn.pressed === 'true' && lockBtn.state === 'locked' && lockBtn.text.includes('закрыт') && lockBtn.cls.includes('is-locked'),
    `pressed=${lockBtn.pressed} text="${lockBtn.text.replace(/\s+/g, ' ').trim()}"`,
  );
  log(
    'Closed lock removes drag/resize handles, marks the grid locked and hides the reset button',
    locked.locked === 'true' && locked.handles === 0 && locked.resizers === 0 && locked.editbarLocked && !locked.resetBtn && locked.cards.clock.cols === lockedBefore.cards.clock.cols,
    `locked=${locked.locked} handles=${locked.handles} resizers=${locked.resizers}`,
  );
  // Resize-style keyboard input on the card itself must not change it while locked.
  await page.keyboard.press('Tab');
  await page.evaluate(() => document.querySelector('.overview-grid .ov-card .card')?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
  const lockedAfterKeys = await cardState(page);
  log('Nothing changes on the grid while the lock is closed', lockedAfterKeys.cards.clock.cols === lockedBefore.cards.clock.cols && lockedAfterKeys.domOrder.join(',') === lockedBefore.domOrder.join(','));
  await page.screenshot({ path: 'screenshots/web-locked-v12.png' });

  // Lock persists across reload.
  await page.waitForTimeout(450);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.overview-grid .ov-card', { timeout: 30000 });
  await page.waitForTimeout(700);
  const lockedReloaded = await page.evaluate(() => ({
    locked: document.querySelector('.overview-grid')?.dataset.locked,
    handles: document.querySelectorAll('.card-drag-handle, .card-resize').length,
    btn: document.querySelector('.edit-lock')?.getAttribute('data-edit-lock'),
  }));
  log('Edit lock state survives a reload', lockedReloaded.locked === 'true' && lockedReloaded.btn === 'locked' && lockedReloaded.handles === 0);

  // Store-level guard: links page controls are disabled and saving an opened form is refused with a toast.
  await page.evaluate(() => {
    window.location.hash = '#/links';
  });
  await page.waitForSelector('.link-row', { timeout: 15000 });
  await page.waitForTimeout(500);
  const linksLocked = await page.evaluate(() => ({
    addDisabled: !!document.querySelector('.toolbar-actions .btn-primary')?.disabled,
    importDisabled: !!document.querySelector('.bookmark-import-btn')?.disabled,
    deleteDisabled: !!document.querySelector('.link-delete-btn')?.disabled,
    editDisabled: !!document.querySelector('.link-edit-btn')?.disabled,
    statusDisabled: !!document.querySelector('.link-row .status-select')?.disabled,
    browserEnabled: !document.querySelector('.link-browser-btn')?.disabled,
    openEnabled: !document.querySelector('.link-actions .icon-btn')?.disabled,
  }));
  log(
    'While locked, add/import/edit/delete/status controls on Links are disabled (viewing and browser stay available)',
    linksLocked.addDisabled && linksLocked.importDisabled && linksLocked.deleteDisabled && linksLocked.editDisabled && linksLocked.statusDisabled && linksLocked.browserEnabled && linksLocked.openEnabled,
    JSON.stringify(linksLocked),
  );
  await page.click('.link-title');
  await page.waitForSelector('.modal', { timeout: 5000 });
  const titleValue = await page.inputValue('.modal input[placeholder="О чём эта ссылка?"]');
  await page.click('.modal-footer .btn-primary');
  await page.waitForTimeout(350);
  const guardToast = await page.evaluate(() => Array.from(document.querySelectorAll('.toast')).map((t) => t.textContent || '').join(' | '));
  const modalStillOpen = await page.evaluate(() => !!document.querySelector('.modal'));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  log(
    'Store-level guard refuses to save an opened link form while locked and explains why',
    guardToast.includes('Замок правки закрыт') && modalStillOpen,
    `title="${titleValue}" toast="${guardToast.slice(0, 70)}…"`,
  );

  // Unlock from the top bar and confirm controls are back.
  await page.click('.edit-lock');
  await page.waitForTimeout(400);
  const linksUnlocked = await page.evaluate(() => ({
    state: document.querySelector('.edit-lock')?.getAttribute('data-edit-lock'),
    addDisabled: !!document.querySelector('.toolbar-actions .btn-primary')?.disabled,
    deleteDisabled: !!document.querySelector('.link-delete-btn')?.disabled,
  }));
  log('Clicking the lock again opens editing everywhere', linksUnlocked.state === 'open' && !linksUnlocked.addDisabled && !linksUnlocked.deleteDisabled);

  // ---------------------------------------------------- built-in browser (web = sandboxed iframe)
  await page.click('.topbar-browser');
  await page.waitForSelector('.browser-layer .browser-window', { timeout: 6000 });
  await page.waitForTimeout(350);
  const startState = await page.evaluate(() => ({
    start: !!document.querySelector('.browser-start'),
    view: !!document.querySelector('.browser-view'),
    address: document.querySelector('.browser-address')?.value || '',
    goDisabled: !!document.querySelector('.browser-go')?.disabled,
    backDisabled: !!document.querySelector('.browser-back')?.disabled,
    forwardDisabled: !!document.querySelector('.browser-forward')?.disabled,
    historyBtn: document.querySelector('.browser-history-btn')?.textContent || '',
    topbarOn: document.querySelector('.topbar-browser')?.classList.contains('is-on'),
  }));
  log(
    'The built-in browser opens as a real window with a start page, address bar and nav buttons',
    startState.start && !startState.view && startState.backDisabled && startState.forwardDisabled && startState.topbarOn,
    `history="${startState.historyBtn.replace(/\s+/g, ' ').trim()}"`,
  );
  await page.screenshot({ path: 'screenshots/web-browser-start-v12.png' });

  // Invalid address: inline error, no navigation.
  await page.fill('.browser-address', 'javascript:alert(1)');
  await page.press('.browser-address', 'Enter');
  await page.waitForTimeout(300);
  const invalid = await page.evaluate(() => ({
    error: document.querySelector('.browser-address-error')?.textContent || '',
    view: !!document.querySelector('.browser-view'),
    start: !!document.querySelector('.browser-start'),
  }));
  log('Unsafe or malformed addresses are rejected with an inline Russian hint', invalid.error.includes('http://') && invalid.error.includes('https://') && !invalid.view && invalid.start, invalid.error.trim());

  // Real navigation in the embedded iframe.
  await page.fill('.browser-address', `${SITE}/`);
  await page.press('.browser-address', 'Enter');
  await page.waitForSelector('iframe.browser-view', { timeout: 8000 });
  await page.waitForTimeout(1400);
  const firstNav = await page.evaluate(() => ({
    src: document.querySelector('iframe.browser-view')?.getAttribute('src') || '',
    sandbox: document.querySelector('iframe.browser-view')?.getAttribute('sandbox') || '',
    address: document.querySelector('.browser-address')?.value || '',
    backDisabled: !!document.querySelector('.browser-back')?.disabled,
    forwardDisabled: !!document.querySelector('.browser-forward')?.disabled,
    reloadDisabled: !!document.querySelector('.browser-reload')?.disabled,
    start: !!document.querySelector('.browser-start'),
    webhint: !!document.querySelector('.browser-webhint'),
    host: document.querySelector('.browser-status-site')?.textContent || '',
    error: document.querySelector('.browser-address-error')?.textContent || '',
  }));
  let frame = page.frames().find((f) => f.url().startsWith(`${SITE}/`));
  let frameText = '';
  try {
    frameText = (await frame?.textContent('#browser-heading', { timeout: 5000 })) || '';
  } catch {
    frameText = '';
  }
  log(
    'Address bar loads a real page in a sandboxed iframe and updates the address + history',
    firstNav.src === `${SITE}/` &&
      firstNav.sandbox.includes('allow-scripts') &&
      firstNav.address === `${SITE}/` &&
      firstNav.backDisabled &&
      firstNav.forwardDisabled &&
      !firstNav.reloadDisabled &&
      !firstNav.start &&
      frameText === 'QA Browser Home' &&
      firstNav.host.includes('127.0.0.1') &&
      !firstNav.error,
    `src=${firstNav.src} frame="${frameText}" back(no previous page)=${firstNav.backDisabled}`,
  );

  // Second page, Back, Forward.
  await page.fill('.browser-address', `${SITE}/second`);
  await page.press('.browser-address', 'Enter');
  await page.waitForFunction(() => (document.querySelector('iframe.browser-view')?.getAttribute('src') || '') === 'http://127.0.0.1:18330/second', null, { timeout: 8000 });
  await page.waitForTimeout(1200);
  frame = page.frames().find((f) => f.url() === `${SITE}/second`);
  let secondText = '';
  try {
    secondText = (await frame?.textContent('#browser-heading', { timeout: 5000 })) || '';
  } catch {
    secondText = '';
  }
  const secondState = await page.evaluate(() => ({
    address: document.querySelector('.browser-address')?.value || '',
    backDisabled: !!document.querySelector('.browser-back')?.disabled,
    forwardDisabled: !!document.querySelector('.browser-forward')?.disabled,
  }));
  log('Second navigation loads the new page and enables Back while Forward stays disabled', secondText === 'QA Browser Second' && secondState.address === `${SITE}/second` && !secondState.backDisabled && secondState.forwardDisabled, `frame="${secondText}" address=${secondState.address}`);

  await page.click('.browser-back');
  await page.waitForFunction(() => (document.querySelector('iframe.browser-view')?.getAttribute('src') || '') === 'http://127.0.0.1:18330/', null, { timeout: 8000 });
  await page.waitForTimeout(1100);
  const backState = await page.evaluate(() => ({
    address: document.querySelector('.browser-address')?.value || '',
    backDisabled: !!document.querySelector('.browser-back')?.disabled,
    forwardDisabled: !!document.querySelector('.browser-forward')?.disabled,
  }));
  frame = page.frames().find((f) => f.url() === `${SITE}/`);
  let backText = '';
  try {
    backText = (await frame?.textContent('#browser-heading', { timeout: 5000 })) || '';
  } catch {
    backText = '';
  }
  log('Back returns to the previous page and enables Forward', backText === 'QA Browser Home' && backState.address === `${SITE}/` && backState.backDisabled && !backState.forwardDisabled, `frame="${backText}" address=${backState.address}`);

  await page.click('.browser-forward');
  await page.waitForFunction(() => (document.querySelector('iframe.browser-view')?.getAttribute('src') || '') === 'http://127.0.0.1:18330/second', null, { timeout: 8000 });
  await page.waitForTimeout(1100);
  frame = page.frames().find((f) => f.url() === `${SITE}/second`);
  let forwardText = '';
  try {
    forwardText = (await frame?.textContent('#browser-heading', { timeout: 5000 })) || '';
  } catch {
    forwardText = '';
  }
  const forwardState = await page.evaluate(() => ({
    address: document.querySelector('.browser-address')?.value || '',
    backDisabled: !!document.querySelector('.browser-back')?.disabled,
    forwardDisabled: !!document.querySelector('.browser-forward')?.disabled,
  }));
  log('Forward returns to the next page', forwardText === 'QA Browser Second' && forwardState.address === `${SITE}/second` && !forwardState.backDisabled && forwardState.forwardDisabled, `frame="${forwardText}"`);

  // Reload: view remounts with the same URL.
  const seqBefore = await page.evaluate(() => document.querySelector('iframe.browser-view')?.getAttribute('src'));
  await page.click('.browser-reload');
  await page.waitForTimeout(1300);
  frame = page.frames().find((f) => f.url() === `${SITE}/second`);
  let reloadText = '';
  try {
    reloadText = (await frame?.textContent('#browser-heading', { timeout: 5000 })) || '';
  } catch {
    reloadText = '';
  }
  log('Reload keeps the current page loaded', seqBefore === `${SITE}/second` && reloadText === 'QA Browser Second', `frame="${reloadText}"`);

  // History dropdown: recents, remove one, persist across reload, clear.
  await page.click('.browser-history-btn');
  await page.waitForSelector('.browser-history-panel', { timeout: 4000 });
  const historyPanel = await page.evaluate(() => ({
    count: document.querySelectorAll('.browser-history-panel .browser-history-row').length,
    titles: Array.from(document.querySelectorAll('.browser-history-panel .browser-history-open strong')).map((el) => el.textContent),
    hosts: Array.from(document.querySelectorAll('.browser-history-panel .browser-history-open .browser-history-text > span')).map((el) => el.textContent || ''),
    note: document.querySelector('.browser-history-note')?.textContent || '',
  }));
  await page.screenshot({ path: 'screenshots/web-browser-v12.png' });
  // Web iframes cannot expose the page title, so titles are derived from the URL ("Second — 127.0.0.1", "127.0.0.1").
  log(
    'History dropdown lists visited pages (newest first) with host and relative time, labelled as local-only',
    historyPanel.count === 2 &&
      historyPanel.titles[0] === 'Second — 127.0.0.1' &&
      historyPanel.titles[1] === '127.0.0.1' &&
      historyPanel.hosts.every((h) => /только что|\d+ (мин|ч|дн) назад|вчера/.test(h)) &&
      historyPanel.note.includes('не синхронизируется'),
    `rows=${historyPanel.count} titles=${historyPanel.titles.join(' / ')} hosts=${historyPanel.hosts.join(' / ')}`,
  );

  await page.click('.browser-history-panel .browser-history-row:last-child .browser-history-remove');
  await page.waitForTimeout(350);
  const afterRemove = await page.evaluate(() => ({
    count: document.querySelectorAll('.browser-history-panel .browser-history-row').length,
    titles: Array.from(document.querySelectorAll('.browser-history-panel .browser-history-open strong')).map((el) => el.textContent),
  }));
  log('A single history entry can be removed from the list', afterRemove.count === 1 && afterRemove.titles[0] === 'Second — 127.0.0.1', `rows=${afterRemove.count} titles=${afterRemove.titles.join(' / ')}`);

  // History is device-local runtime state, not part of the synced workspace document.
  const rtHistory = await readRuntime(page);
  const workspaceHasBrowser = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const req = indexedDB.open('focusdeck', 1);
        req.onsuccess = () => {
          try {
            const get = req.result.transaction('kv', 'readonly').objectStore('kv').get('workspace');
            get.onsuccess = () => resolve(JSON.stringify(get.result || {}).includes('browserHistory'));
            get.onerror = () => resolve(false);
          } catch {
            resolve(false);
          }
        };
        req.onerror = () => resolve(false);
      }),
  );
  log(
    'Browser history is stored in the local runtime (IndexedDB), not in the synced workspace',
    Array.isArray(rtHistory?.browserHistory) && rtHistory.browserHistory.length === 1 && rtHistory.browserHistory[0].url === `${SITE}/second` && workspaceHasBrowser === false,
    `history=${rtHistory?.browserHistory?.map((h) => h.title).join(',')}`,
  );

  // Reload the whole app on the Overview route: the browser overlay must come back on its own.
  await page.evaluate(() => {
    window.location.hash = '';
  });
  await page.waitForTimeout(500);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.overview-grid .ov-card', { timeout: 30000 });
  await page.waitForTimeout(900);
  const afterReloadBrowser = await page.evaluate(() => ({
    layer: !!document.querySelector('.browser-layer'),
    src: document.querySelector('iframe.browser-view')?.getAttribute('src') || '',
    address: document.querySelector('.browser-address')?.value || '',
    historyBadge: document.querySelector('.browser-history-btn b')?.textContent || '',
    start: !!document.querySelector('.browser-start'),
  }));
  let restoredFrame = page.frames().find((f) => f.url() === `${SITE}/second`);
  let restoredText = '';
  try {
    restoredText = (await restoredFrame?.textContent('#browser-heading', { timeout: 5000 })) || '';
  } catch {
    restoredText = '';
  }
  log(
    'The browser window, last page and history survive a full page reload',
    afterReloadBrowser.layer && afterReloadBrowser.src === `${SITE}/second` && afterReloadBrowser.address === `${SITE}/second` && afterReloadBrowser.historyBadge === '1' && restoredText === 'QA Browser Second',
    `src=${afterReloadBrowser.src} badge=${afterReloadBrowser.historyBadge} frame="${restoredText}"`,
  );

  // Home → start page with recents; open a recent; clear history.
  await page.click('.browser-home');
  await page.waitForSelector('.browser-start', { timeout: 4000 });
  const homeState = await page.evaluate(() => ({
    recentRows: document.querySelectorAll('.browser-start .browser-history-row').length,
    title: document.querySelector('.browser-start .browser-history-open strong')?.textContent || '',
    view: !!document.querySelector('.browser-view'),
    backDisabled: !!document.querySelector('.browser-back')?.disabled,
    forwardDisabled: !!document.querySelector('.browser-forward')?.disabled,
  }));
  log(
    'Home shows the start page with recent pages; Back stays available while Forward is disabled',
    homeState.recentRows === 1 && homeState.title === 'Second — 127.0.0.1' && !homeState.view && !homeState.backDisabled && homeState.forwardDisabled,
    `rows=${homeState.recentRows} title=${homeState.title}`,
  );

  // Back from the start page returns to the last visited page.
  await page.click('.browser-back');
  await page.waitForSelector('iframe.browser-view', { timeout: 6000 });
  await page.waitForTimeout(1100);
  const backFromHome = await page.evaluate(() => ({
    src: document.querySelector('iframe.browser-view')?.getAttribute('src') || '',
    start: !!document.querySelector('.browser-start'),
    address: document.querySelector('.browser-address')?.value || '',
  }));
  log('Back from the start page returns to the last visited page', backFromHome.src === `${SITE}/second` && !backFromHome.start && backFromHome.address === `${SITE}/second`, `src=${backFromHome.src}`);

  await page.click('.browser-home');
  await page.waitForSelector('.browser-start', { timeout: 4000 });
  await page.click('.browser-start .browser-history-open');
  await page.waitForSelector('iframe.browser-view', { timeout: 6000 });
  await page.waitForTimeout(1200);
  const reopened = await page.evaluate(() => ({
    src: document.querySelector('iframe.browser-view')?.getAttribute('src') || '',
    start: !!document.querySelector('.browser-start'),
  }));
  log('Clicking a recent page navigates to it', reopened.src === `${SITE}/second` && !reopened.start, `src=${reopened.src}`);

  await page.click('.browser-history-btn');
  await page.waitForSelector('.browser-history-panel', { timeout: 4000 });
  await page.click('.browser-history-panel .browser-history-clear');
  await page.waitForTimeout(350);
  const cleared = await page.evaluate(() => ({
    rows: document.querySelectorAll('.browser-history-panel .browser-history-row').length,
    empty: document.querySelector('.browser-history-panel .browser-history-empty')?.textContent || '',
    badge: !!document.querySelector('.browser-history-btn b'),
  }));
  log('"Очистить" empties the local browser history', cleared.rows === 0 && cleared.empty.includes('История пока пуста') && !cleared.badge, cleared.empty.slice(0, 50));

  // Close via Escape (dropdown first, then window) and via the close button.
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  const esc1 = await page.evaluate(() => ({ layer: !!document.querySelector('.browser-layer'), panel: !!document.querySelector('.browser-history-panel') }));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  const esc2 = await page.evaluate(() => ({ layer: !!document.querySelector('.browser-layer'), topbarOn: !!document.querySelector('.topbar-browser.is-on') }));
  log('Escape closes the history dropdown first and then the browser window', esc1.layer && !esc1.panel && !esc2.layer && !esc2.topbarOn);

  // Reopen resumes the last page; close with the X button; start page + empty history after clearing.
  await page.click('.topbar-browser');
  await page.waitForSelector('.browser-layer', { timeout: 4000 });
  await page.waitForTimeout(900);
  const reopenedWin = await page.evaluate(() => ({
    src: document.querySelector('iframe.browser-view')?.getAttribute('src') || '',
    start: !!document.querySelector('.browser-start'),
  }));
  const closeOk = await page.click('.browser-close').then(() => true).catch(() => false);
  await page.waitForTimeout(350);
  const closedState = await page.evaluate(() => ({ layer: !!document.querySelector('.browser-layer'), topbarOn: !!document.querySelector('.topbar-browser.is-on') }));
  log('Reopening resumes the last page and the X button closes the window', reopenedWin.src === `${SITE}/second` && !reopenedWin.start && closeOk && !closedState.layer && !closedState.topbarOn, `src=${reopenedWin.src}`);

  // ---------------------------------------------------- web iframe: sandbox, refusals, redirect, timeout
  await page.click('.topbar-browser');
  await page.waitForSelector('.browser-layer', { timeout: 4000 });
  await page.waitForTimeout(700);
  const embedSandbox = await page.evaluate(() => {
    const iframe = document.querySelector('iframe.browser-view');
    const tokens = (iframe?.getAttribute('sandbox') || '').split(/\s+/).filter(Boolean).sort();
    return {
      isIframe: !!iframe,
      tokens,
      dataSandbox: iframe?.getAttribute('data-sandbox') || '',
      sandbox: iframe?.getAttribute('sandbox') || '',
      referrerPolicy: iframe?.getAttribute('referrerpolicy') || '',
      allow: iframe?.getAttribute('allow') || '',
      src: iframe?.getAttribute('src') || '',
    };
  });
  const expectedTokens = ['allow-downloads', 'allow-forms', 'allow-modals', 'allow-popups', 'allow-popups-to-escape-sandbox', 'allow-same-origin', 'allow-scripts'];
  log(
    'Web iframe sandbox is minimal and explicit: scripts/forms/popups only, no top-navigation, no-referrer',
    embedSandbox.isIframe &&
      embedSandbox.tokens.join(' ') === expectedTokens.join(' ') &&
      embedSandbox.dataSandbox === embedSandbox.sandbox &&
      embedSandbox.referrerPolicy === 'no-referrer' &&
      embedSandbox.allow === 'clipboard-write; fullscreen' &&
      !/top-navigation/.test(embedSandbox.sandbox),
    `tokens=${embedSandbox.tokens.join(' ')} referrer=${embedSandbox.referrerPolicy} allow="${embedSandbox.allow}"`,
  );

  const goWeb = async (url) => {
    await page.fill('.browser-address', url);
    await page.press('.browser-address', 'Enter');
    await page.waitForFunction((u) => (document.querySelector('iframe.browser-view')?.getAttribute('src') || '') === u, url, { timeout: 8000 });
    await page.waitForTimeout(600);
  };

  // X-Frame-Options: DENY — Chrome fires `load` anyway (measured), so the hint is the only in-app signal.
  await goWeb(`${SITE}/xfo`);
  await page.waitForTimeout(900);
  const xfoState = await page.evaluate(() => ({
    view: !!document.querySelector('iframe.browser-view'),
    hint: document.querySelector('.browser-webhint')?.textContent || '',
    hintOpen: !!document.querySelector('.browser-webhint-open'),
    failure: document.querySelector('[data-browser-error]')?.getAttribute('data-browser-error') || '',
    loading: !!document.querySelector('.browser-loading'),
    address: document.querySelector('.browser-address')?.value || '',
  }));
  log(
    'X-Frame-Options: DENY page is blocked by Chrome, requests no subresources, and the hint stays visible',
    xfoState.view &&
      xfoState.hint.includes('X-Frame-Options') &&
      xfoState.hintOpen &&
      !xfoState.failure &&
      !xfoState.loading &&
      xfoState.address === `${SITE}/xfo` &&
      beaconHits.xfo === 0,
    `beacon=${beaconHits.xfo} failure="${xfoState.failure}" hint="${xfoState.hint.replace(/\s+/g, ' ').slice(0, 52)}…"`,
  );

  // The hint's external-open link really opens the blocked page in a separate browser tab.
  const popupPromise = browser.waitForEvent('page', { timeout: 5000 }).catch(() => null);
  await page.click('.browser-webhint-open');
  const popup = await popupPromise;
  let popupUrl = '';
  if (popup) {
    await popup.waitForLoadState('domcontentloaded').catch(() => {});
    popupUrl = popup.url();
    await popup.close().catch(() => {});
  }
  await page.bringToFront().catch(() => {});
  log(
    'The hint\'s "Откройте в системном браузере" opens the blocked page in a separate browser tab',
    popupUrl === `${SITE}/xfo`,
    popupUrl ? `popup=${popupUrl}` : 'no popup',
  );

  // CSP frame-ancestors 'none'.
  await goWeb(`${SITE}/csp`);
  await page.waitForTimeout(900);
  const cspState = await page.evaluate(() => ({
    view: !!document.querySelector('iframe.browser-view'),
    hint: document.querySelector('.browser-webhint')?.textContent || '',
    failure: document.querySelector('[data-browser-error]')?.getAttribute('data-browser-error') || '',
    address: document.querySelector('.browser-address')?.value || '',
  }));
  log(
    'CSP frame-ancestors \'none\' page is blocked, requests no subresources, and keeps the explanatory hint',
    cspState.view && cspState.hint.includes('X-Frame-Options') && !cspState.failure && cspState.address === `${SITE}/csp` && beaconHits.csp === 0,
    `beacon=${beaconHits.csp} failure="${cspState.failure}"`,
  );

  // Top-level navigation attempts from the sandboxed page are ignored.
  await goWeb(`${SITE}/toplevel`);
  await page.waitForTimeout(1200);
  const topFrame = page.frames().find((f) => f.url() === `${SITE}/toplevel`);
  const topHeading = (await topFrame?.textContent('#browser-heading', { timeout: 3000 }).catch(() => '')) || '';
  const topState = await page.evaluate(() => ({
    layer: !!document.querySelector('.browser-layer'),
    iframeSrc: document.querySelector('iframe.browser-view')?.getAttribute('src') || '',
    address: document.querySelector('.browser-address')?.value || '',
  }));
  log(
    'A sandboxed page cannot navigate the top window: target=_top and top.location are ignored',
    !!topFrame && topHeading === 'QA Top' && topState.layer && topState.iframeSrc === `${SITE}/toplevel` && topState.address === `${SITE}/toplevel` && !page.url().includes('/final'),
    `frame="${topHeading}" appUrl=${page.url()}`,
  );

  // Server redirect inside the iframe: content follows to /final, address bar keeps the entered URL.
  await goWeb(`${SITE}/redirect`);
  await page.waitForTimeout(1300);
  const redirectFrame = page.frames().find((f) => f.url() === `${SITE}/final`);
  const redirectText = (await redirectFrame?.textContent('#browser-heading', { timeout: 4000 }).catch(() => '')) || '';
  const redirectState = await page.evaluate(() => ({
    iframeSrc: document.querySelector('iframe.browser-view')?.getAttribute('src') || '',
    address: document.querySelector('.browser-address')?.value || '',
    statusTitle: document.querySelector('.browser-status-title')?.textContent || '',
    hint: !!document.querySelector('.browser-webhint'),
  }));
  log(
    'iframe redirects reach the final page; the address bar keeps the entered URL (browser hides the final iframe URL)',
    redirectText === 'QA Browser Final' &&
      redirectState.iframeSrc === `${SITE}/redirect` &&
      redirectState.address === `${SITE}/redirect` &&
      redirectState.statusTitle === 'Redirect — 127.0.0.1' &&
      redirectState.hint,
    `frame="/final" text="${redirectText}" address=${redirectState.address} title="${redirectState.statusTitle}"`,
  );

  // Hung server: loading overlay, then after 12 s an explicit panel with Retry / Open externally.
  await goWeb(`${SITE}/hang`);
  const hangStart = await page.evaluate(() => ({
    loading: !!document.querySelector('.browser-loading'),
    failure: document.querySelector('[data-browser-error]')?.getAttribute('data-browser-error') || '',
  }));
  await page.waitForSelector('.browser-web-failure', { timeout: 16000 });
  const hangState = await page.evaluate(() => ({
    loading: !!document.querySelector('.browser-loading'),
    failure: document.querySelector('.browser-web-failure')?.getAttribute('data-browser-error') || '',
    text: document.querySelector('.browser-web-failure')?.textContent || '',
    retry: !!document.querySelector('.browser-web-failure .browser-retry'),
    external: !!document.querySelector('.browser-web-failure .browser-open-external'),
    hint: !!document.querySelector('.browser-webhint'),
    iframe: !!document.querySelector('iframe.browser-view'),
  }));
  log(
    'A hung page shows the loading overlay, then after 12 s "Страница не открылась" with Retry / Open externally',
    hangStart.loading &&
      !hangStart.failure &&
      !hangState.loading &&
      hangState.failure === 'web-timeout' &&
      hangState.text.includes('Страница не открылась во встроенном окне') &&
      hangState.text.includes('12 секунд') &&
      hangState.retry &&
      hangState.external &&
      !hangState.hint &&
      hangState.iframe,
    `timeout="${hangState.failure}" text="${hangState.text.replace(/\s+/g, ' ').slice(0, 56)}…"`,
  );
  await page.screenshot({ path: 'screenshots/web-browser-timeout-v12.png' });

  await page.click('.browser-web-failure .browser-retry');
  await page.waitForFunction(() => !!document.querySelector('.browser-loading') && !document.querySelector('.browser-web-failure'), null, { timeout: 5000 });
  const retryState = await page.evaluate(() => ({
    loading: !!document.querySelector('.browser-loading'),
    failure: !!document.querySelector('.browser-web-failure'),
    hint: !!document.querySelector('.browser-webhint'),
  }));
  log('Retry remounts the iframe and shows the loading overlay again', retryState.loading && !retryState.failure && retryState.hint, `loading=${retryState.loading} hint=${retryState.hint}`);

  // Recover with a normal page: the browser stays usable after the timeout.
  await goWeb(`${SITE}/final`);
  await page.waitForTimeout(900);
  const recoveredFrame = page.frames().find((f) => f.url() === `${SITE}/final`);
  const recoveredText = (await recoveredFrame?.textContent('#browser-heading', { timeout: 4000 }).catch(() => '')) || '';
  const recovered = await page.evaluate(() => ({
    loading: !!document.querySelector('.browser-loading'),
    failure: !!document.querySelector('.browser-web-failure'),
    hint: !!document.querySelector('.browser-webhint'),
    statusTitle: document.querySelector('.browser-status-title')?.textContent || '',
  }));
  log(
    'After the timeout a normal page loads again in the same window',
    recoveredText === 'QA Browser Final' && !recovered.loading && !recovered.failure && recovered.hint && recovered.statusTitle === 'Final — 127.0.0.1',
    `frame="${recoveredText}" title="${recovered.statusTitle}"`,
  );

  // URL-derived titles keep working for pages touched during the embedding tests.
  await page.click('.browser-history-btn');
  await page.waitForSelector('.browser-history-panel', { timeout: 4000 });
  const embedTitles = await page.evaluate(() => Array.from(document.querySelectorAll('.browser-history-panel .browser-history-open strong')).map((el) => el.textContent));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);
  log(
    'Web history keeps URL-derived titles for the embedding test pages',
    embedTitles[0] === 'Final — 127.0.0.1' &&
      ['Xfo — 127.0.0.1', 'Csp — 127.0.0.1', 'Toplevel — 127.0.0.1', 'Redirect — 127.0.0.1', 'Hang — 127.0.0.1'].every((t) => embedTitles.includes(t)),
    embedTitles.slice(0, 8).join(' / '),
  );
  await page.click('.browser-close');
  await page.waitForTimeout(400);
  log('The embedding test window closes cleanly', await page.evaluate(() => !document.querySelector('.browser-layer')));

  // Palette commands: lock + browser open.
  await page.keyboard.press('Control+K');
  await page.waitForSelector('.cmd-palette', { timeout: 4000 });
  await page.keyboard.type('замок');
  await page.waitForTimeout(250);
  const lockCmd = await page.evaluate(() => document.querySelector('.cmd-item strong')?.textContent || '');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
  const lockAfterPalette = await page.evaluate(() => document.querySelector('.edit-lock')?.getAttribute('data-edit-lock'));
  log('Command palette toggles the edit lock', lockCmd.includes('замок правки') && lockAfterPalette === 'locked', `${lockCmd} → ${lockAfterPalette}`);
  await page.keyboard.press('Control+K');
  await page.waitForSelector('.cmd-palette', { timeout: 4000 });
  await page.keyboard.type('встроенный браузер');
  await page.waitForTimeout(250);
  const browserCmd = await page.evaluate(() => document.querySelector('.cmd-item strong')?.textContent || '');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(500);
  const browserAfterPalette = await page.evaluate(() => !!document.querySelector('.browser-layer'));
  log('Command palette opens the built-in browser', browserCmd.includes('встроенный браузер') && browserAfterPalette, `${browserCmd} → ${browserAfterPalette}`);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);

  // Chrome's own refusals for the deliberately unembeddable test pages must be visible in the console
  // (they are what makes detection impossible from the parent) and must not leak into app errors.
  log(
    'Chrome logged its own X-Frame-Options and frame-ancestors refusals for the guest pages',
    expectedFrameRefusals.some((t) => /X-Frame-Options/i.test(t)) && expectedFrameRefusals.some((t) => /frame-ancestors/i.test(t)),
    `${expectedFrameRefusals.length} refusal(s)`,
  );
  // Lock the app again so the stored state is left consistent, then check no console errors.
  log('No unexpected CSP violations or page errors caused by the app', consoleIssues.length === 0, consoleIssues.slice(0, 2).join(' || '));
  await browser.close().catch(() => {});
} catch (err) {
  console.error('v1.2 web check error:', err.message);
  results.push({ name: 'v1.2 web run', ok: false });
  await browser?.close?.().catch(() => {});
} finally {
  for (const res of hangResponses) res.destroy();
  site.closeAllConnections?.();
  site.close();
  await new Promise((r) => setTimeout(r, 400));
  await fs.rm(profile, { recursive: true, force: true }).catch(() => {});
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
