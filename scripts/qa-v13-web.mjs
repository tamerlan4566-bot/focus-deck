// Web QA for Focus Deck 1.3.0 (PWA build):
// one-click downloads (topbar button, Settings card, command palette, modal with OS detection),
// Linux/Windows recommendation, open-source links, CSP + referrer hardening, service worker version.
// Usage: start `npx vite preview --host 127.0.0.1 --port 4180 --strictPort`, then `node scripts/qa-v13-web.mjs`.
import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright-core';

const CHROME = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const BASE = process.env.QA_URL || 'http://127.0.0.1:4180/';
const VERSION = JSON.parse(await fs.readFile(path.join(process.cwd(), 'package.json'), 'utf8')).version;
const TAG = `v${VERSION}`;
const RELEASE_BASE = `https://github.com/tamerlan4566-bot/focus-deck/releases/download/${TAG}/`;
const root = process.cwd();

const results = [];
const log = (name, ok, extra = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`);
};

async function newPage(browser, { userAgent, viewport, profile } = {}) {
  const ctx = await browser.newContext({
    viewport: viewport || { width: 1440, height: 980 },
    locale: 'ru-RU',
    timezoneId: 'Europe/Moscow',
    ...(userAgent ? { userAgent } : {}),
  });
  const page = await ctx.newPage();
  const issues = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error' && /content security policy|refused to (frame|connect|load|execute)|violates/i.test(msg.text())) {
      issues.push(msg.text().slice(0, 200));
    }
  });
  page.on('pageerror', (err) => issues.push(`pageerror: ${err.message}`));
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.overview-grid .ov-card', { timeout: 30000 });
  await page.waitForTimeout(900);
  return { ctx, page, issues };
}

let browser;
try {
  browser = await chromium.launch({ executablePath: CHROME, headless: true });

  // ---------------------------------------------------- document hardening + version
  const html = await (await fetch(BASE)).text();
  const csp = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)"/i)?.[1] || '';
  log(
    'Production HTML carries the strict CSP (self-only scripts, object-src none, http(s) frames only)',
    csp.includes("default-src 'self'") &&
      csp.includes("script-src 'self'") &&
      csp.includes("object-src 'none'") &&
      csp.includes("base-uri 'self'") &&
      csp.includes("form-action 'none'") &&
      csp.includes('frame-src http: https:'),
    csp.slice(0, 90),
  );
  log(
    'Production HTML sends no referrer',
    /<meta name="referrer" content="no-referrer"/i.test(html),
    html.match(/<meta name="referrer"[^>]*>/i)?.[0] || 'missing',
  );
  const sw = await (await fetch(`${BASE}sw.js`)).text();
  log(
    `Service worker cache is versioned focus-deck-${TAG}`,
    sw.includes(`focus-deck-${TAG}`) && !sw.includes('focus-deck-v1.2.1'),
    sw.split('\n').find((l) => l.includes('VERSION'))?.trim() || '',
  );

  // ---------------------------------------------------- Windows visitor (default Chrome UA)
  const win = await newPage(browser, {});
  const { page } = win;
  const top = await page.evaluate(() => ({
    cls: document.querySelector('.app')?.className || '',
    download: document.querySelector('.topbar-download')?.textContent?.trim() || '',
    hasDownload: !!document.querySelector('.topbar-download'),
    platform: document.querySelector('.app')?.classList.contains('platform-web'),
  }));
  log(
    'Web topbar shows the one-click «Скачать» button with the detected Windows OS class',
    top.hasDownload && top.download.includes('Скачать') && top.platform && top.cls.includes('os-windows') && top.cls.includes('platform-web'),
    `class="${top.cls}" btn="${top.download}"`,
  );
  await page.screenshot({ path: 'screenshots/web-topbar-download-v13.png' });

  await page.click('.topbar-download');
  await page.waitForSelector('.download-modal .download-option', { timeout: 4000 });
  await page.waitForTimeout(300);
  const modalWin = await page.evaluate(() => ({
    title: document.querySelector('.download-modal h2')?.textContent || '',
    eyebrow: document.querySelector('.download-modal .eyebrow')?.textContent || '',
    lead: document.querySelector('.download-modal .download-lead')?.textContent || '',
    options: Array.from(document.querySelectorAll('.download-modal .download-option')).map((a) => ({
      id: a.dataset.asset,
      href: a.getAttribute('href'),
      target: a.getAttribute('target'),
      rel: a.getAttribute('rel'),
      rec: a.dataset.recommended,
      file: a.dataset.file,
      title: a.querySelector('strong')?.textContent || '',
      badge: a.querySelector('.download-option-badge')?.textContent || '',
    })),
    groups: Array.from(document.querySelectorAll('.download-modal .download-group-label')).map((el) => el.textContent || ''),
    links: Array.from(document.querySelectorAll('.download-modal .download-links a')).map((a) => [a.dataset.link, a.getAttribute('href')]),
    openBadge: document.querySelector('.download-modal .download-open-badge')?.textContent || '',
  }));
  await page.screenshot({ path: 'screenshots/web-download-modal-v13.png' });
  const expectedFiles = [
    `FocusDeck-Setup-${VERSION}.exe`,
    `FocusDeck-Portable-${VERSION}.exe`,
    `FocusDeck-${VERSION}-Linux-x64.AppImage`,
    `FocusDeck-${VERSION}-Linux-x64.deb`,
    `FocusDeck-${VERSION}-Linux-x64.tar.gz`,
  ];
  const recWin = modalWin.options.filter((o) => o.rec === 'true').map((o) => o.id);
  log(
    'Download modal lists Windows + Linux assets with direct one-click GitHub Releases URLs',
    modalWin.title === 'Скачать Focus Deck' &&
      modalWin.eyebrow.includes(VERSION) &&
      modalWin.options.length === 5 &&
      modalWin.options.map((o) => o.file).join(',') === expectedFiles.join(',') &&
      modalWin.options.every((o) => o.href === `${RELEASE_BASE}${o.file}` && o.target === '_blank' && o.rel.includes('noopener') && o.rel.includes('noreferrer')),
    `${modalWin.options.length} assets, first=${modalWin.options[0]?.href}`,
  );
  log(
    'Windows visitor gets the installer recommended for Windows',
    recWin.join(',') === 'windows-installer' && modalWin.lead.includes('Windows') && modalWin.options.find((o) => o.id === 'windows-installer')?.badge.includes('рекомендуем') && modalWin.groups.join('|') === 'Windows · x64|Linux · x64',
    `recommended=${recWin.join(',')} groups=${modalWin.groups.join(' / ')}`,
  );
  const modalLinks = Object.fromEntries(modalWin.links);
  log(
    'Download modal links to open source, MIT license policy and all GitHub releases',
    modalLinks.source === 'https://github.com/tamerlan4566-bot/focus-deck' &&
      modalLinks.releases === 'https://github.com/tamerlan4566-bot/focus-deck/releases' &&
      modalWin.openBadge.includes('открытый код'),
    `links=${Object.keys(modalLinks).join(',')} badge="${modalWin.openBadge}"`,
  );
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);
  log('Escape closes the download modal', await page.evaluate(() => !document.querySelector('.download-modal')));

  // ---------------------------------------------------- Settings cards
  await page.evaluate(() => {
    window.location.hash = '#/settings';
  });
  await page.waitForSelector('.settings-download-card', { timeout: 8000 });
  await page.waitForTimeout(300);
  const settings = await page.evaluate(() => ({
    downloadCard: !!document.querySelector('.settings-download-card'),
    openCard: !!document.querySelector('.settings-opensource-card'),
    action: document.querySelector('[data-action="open-download"]')?.textContent?.trim() || '',
    versionText: document.querySelector('.settings-storage-card .storage-list')?.textContent || '',
    openLinks: Array.from(document.querySelectorAll('.settings-opensource-card a[data-link]')).map((a) => ({
      key: a.dataset.link,
      href: a.getAttribute('href'),
      target: a.getAttribute('target'),
      rel: a.getAttribute('rel'),
    })),
    releases: document.querySelector('.settings-download-card a.btn')?.getAttribute('href') || '',
  }));
  await page.screenshot({ path: 'screenshots/web-settings-v13.png' });
  const openMap = Object.fromEntries(settings.openLinks.map((l) => [l.key, l.href]));
  log(
    'Settings has a download card with the Windows installer action and version 1.3.0',
    settings.downloadCard && settings.action.includes('Windows (.exe)') && settings.versionText.includes(`Focus Deck ${VERSION}`) && settings.releases.endsWith('/releases'),
    `action="${settings.action}" version="${settings.versionText.replace(/\s+/g, ' ').slice(-60)}"`,
  );
  log(
    'Settings «Открытый код» card links to repo, MIT license, security policy, contributing guide (all safe _blank)',
    settings.openCard &&
      openMap.source === 'https://github.com/tamerlan4566-bot/focus-deck' &&
      openMap.license === 'https://github.com/tamerlan4566-bot/focus-deck/blob/main/LICENSE' &&
      openMap.security === 'https://github.com/tamerlan4566-bot/focus-deck/blob/main/SECURITY.md' &&
      openMap.contributing === 'https://github.com/tamerlan4566-bot/focus-deck/blob/main/CONTRIBUTING.md' &&
      settings.openLinks.every((l) => l.target === '_blank' && l.rel.includes('noopener') && l.rel.includes('noreferrer')),
    `links=${settings.openLinks.map((l) => l.key).join(',')}`,
  );

  await page.click('[data-action="open-download"]');
  await page.waitForSelector('.download-modal .download-option', { timeout: 4000 });
  const openedFromSettings = await page.evaluate(() => document.querySelectorAll('.download-modal .download-option').length);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);
  log('Settings «Скачать для Windows» button opens the same download modal', openedFromSettings === 5);

  // ---------------------------------------------------- command palette entry
  await page.keyboard.press('Control+K');
  await page.waitForSelector('.cmd-palette', { timeout: 4000 });
  await page.keyboard.type('скачать приложение');
  await page.waitForTimeout(300);
  const paletteItem = await page.evaluate(() => document.querySelector('.cmd-item strong')?.textContent || '');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.download-modal .download-option', { timeout: 4000 });
  const modalFromPalette = await page.evaluate(() => ({
    open: !!document.querySelector('.download-modal'),
    palette: !!document.querySelector('.cmd-palette'),
    count: document.querySelectorAll('.download-modal .download-option').length,
  }));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);
  log(
    'Command palette («Скачать приложение для компьютера») opens the download modal and closes itself',
    paletteItem.includes('Скачать приложение') && modalFromPalette.open && !modalFromPalette.palette && modalFromPalette.count === 5,
    `${paletteItem} → open=${modalFromPalette.open}`,
  );
  log('No CSP violations or page errors during the Windows web flow', win.issues.length === 0, win.issues.slice(0, 2).join(' || '));
  await win.ctx.close();

  // ---------------------------------------------------- Linux visitor (UA override)
  const linuxUa = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
  const lin = await newPage(browser, { userAgent: linuxUa });
  const linTop = await lin.page.evaluate(() => document.querySelector('.app')?.className || '');
  await lin.page.click('.topbar-download');
  await lin.page.waitForSelector('.download-modal .download-option', { timeout: 4000 });
  await lin.page.waitForTimeout(300);
  const modalLin = await lin.page.evaluate(() => ({
    lead: document.querySelector('.download-modal .download-lead')?.textContent || '',
    options: Array.from(document.querySelectorAll('.download-modal .download-option')).map((a) => ({
      id: a.dataset.asset,
      rec: a.dataset.recommended,
      badge: a.querySelector('.download-option-badge')?.textContent || '',
      href: a.getAttribute('href'),
    })),
  }));
  await lin.page.screenshot({ path: 'screenshots/web-download-modal-linux-v13.png' });
  const recLin = modalLin.options.filter((o) => o.rec === 'true').map((o) => o.id);
  const appImage = modalLin.options.find((o) => o.id === 'linux-appimage');
  log(
    'Linux visitor gets the AppImage recommended with a direct one-click link',
    linTop.includes('os-linux') &&
      recLin.join(',') === 'linux-appimage' &&
      modalLin.lead.includes('Linux') &&
      appImage?.badge.includes('рекомендуем') &&
      appImage?.href === `${RELEASE_BASE}FocusDeck-${VERSION}-Linux-x64.AppImage`,
    `class="${linTop}" recommended=${recLin.join(',')} href=${appImage?.href}`,
  );
  await lin.page.keyboard.press('Escape');
  await lin.page.waitForTimeout(200);
  await lin.page.evaluate(() => {
    window.location.hash = '#/settings';
  });
  await lin.page.waitForSelector('.settings-download-card', { timeout: 8000 });
  const linAction = await lin.page.evaluate(() => document.querySelector('[data-action="open-download"]')?.textContent?.trim() || '');
  log('Linux visitor sees «Скачать для Linux (AppImage)» in Settings', linAction.includes('Linux (AppImage)'), linAction);
  log('No CSP violations or page errors during the Linux web flow', lin.issues.length === 0, lin.issues.slice(0, 2).join(' || '));
  await lin.ctx.close();

  // ---------------------------------------------------- narrow mobile viewport
  const mobile = await newPage(browser, {
    viewport: { width: 390, height: 844 },
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36',
  });
  const mobileTop = await mobile.page.evaluate(() => ({
    cls: document.querySelector('.app')?.className || '',
    download: !!document.querySelector('.topbar-download'),
    overflow: document.documentElement.scrollWidth - window.innerWidth,
  }));
  await mobile.page.click('.topbar-download');
  await mobile.page.waitForSelector('.download-modal .download-option', { timeout: 4000 });
  await mobile.page.waitForTimeout(300);
  const mobileModal = await mobile.page.evaluate(() => {
    const m = document.querySelector('.download-modal');
    const r = m?.getBoundingClientRect();
    return {
      count: document.querySelectorAll('.download-modal .download-option').length,
      rec: Array.from(document.querySelectorAll('.download-modal .download-option[data-recommended="true"]')).length,
      lead: document.querySelector('.download-modal .download-lead')?.textContent || '',
      fits: !!r && r.left >= 0 && r.right <= window.innerWidth + 1,
      scrollable: !!m && m.scrollHeight >= m.clientHeight,
      docOverflow: document.documentElement.scrollWidth - window.innerWidth,
    };
  });
  await mobile.page.screenshot({ path: 'screenshots/web-download-modal-mobile-v13.png' });
  log(
    'Mobile visitor (Android) sees the button and all 5 files without a forced recommendation; modal fits the viewport',
    mobileTop.download &&
      mobileTop.cls.includes('os-android') &&
      mobileTop.overflow <= 0 &&
      mobileModal.count === 5 &&
      mobileModal.rec === 0 &&
      mobileModal.lead.includes('не удалось') &&
      mobileModal.fits &&
      mobileModal.docOverflow <= 0,
    `class="${mobileTop.cls}" overflow=${mobileTop.overflow}/${mobileModal.docOverflow} fits=${mobileModal.fits} rec=${mobileModal.rec}`,
  );
  await mobile.ctx.close();
} catch (err) {
  console.error('v1.3 web check error:', err.message);
  results.push({ name: 'v1.3 web run', ok: false });
  await browser?.close?.().catch(() => {});
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
