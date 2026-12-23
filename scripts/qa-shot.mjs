import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright-core';

const CHROME = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const BASE = process.env.QA_URL || 'http://127.0.0.1:4173/';
const OUT = path.resolve('screenshots');
const only = process.argv[2] || 'all';

await fs.mkdir(OUT, { recursive: true });

const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--force-device-scale-factor=1', '--hide-scrollbars=false'] });

async function capture(name, viewport, fn) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1, locale: 'ru-RU', timezoneId: 'Europe/Moscow' });
  const page = await context.newPage();
  const errors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error' || msg.type() === 'warning') {
      const text = msg.text();
      if (!/MQTT|WebSocket|favicon|Failed to load resource/i.test(text)) errors.push(`[${msg.type()}] ${text}`);
    }
  });
  page.on('pageerror', (err) => errors.push(`[pageerror] ${err.message}`));
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.overview-grid', { timeout: 20000 });
  await page.waitForTimeout(1600);
  await fn(page);
  await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: true });
  console.log(`saved ${name}.png`, errors.length ? `\n  errors: ${errors.slice(0, 8).join('\n  ')}` : '');
  await context.close();
}

if (only === 'all' || only === 'desktop') {
  for (const route of ['overview', 'links', 'finds', 'radar', 'analytics', 'settings']) {
    await capture(`desktop-${route}`, { width: 1440, height: 980 }, async (page) => {
      if (route !== 'overview') {
        await page.evaluate((r) => { window.location.hash = `#/${r}`; }, route);
        await page.waitForTimeout(700);
      }
    });
  }
  await capture('desktop-sync-modal', { width: 1440, height: 980 }, async (page) => {
    await page.click('.sidebar-sync-btn');
    await page.waitForSelector('.sync-modal');
    await page.waitForTimeout(900);
  });
  await capture('desktop-links-modal', { width: 1440, height: 980 }, async (page) => {
    await page.evaluate(() => { window.location.hash = '#/links'; });
    await page.waitForTimeout(500);
    await page.click('.toolbar-actions .btn-primary');
    await page.waitForSelector('.modal');
    await page.waitForTimeout(400);
  });
}

if (only === 'all' || only === 'wide') {
  await capture('wide-overview', { width: 1680, height: 1050 }, async () => {});
  await capture('mid-overview', { width: 1180, height: 900 }, async () => {});
}

if (only === 'all' || only === 'mobile') {
  for (const route of ['overview', 'links', 'finds', 'radar', 'analytics', 'settings']) {
    await capture(`mobile-${route}`, { width: 390, height: 844 }, async (page) => {
      if (route !== 'overview') {
        await page.evaluate((r) => { window.location.hash = `#/${r}`; }, route);
        await page.waitForTimeout(700);
      }
    });
  }
  await capture('mobile-drawer', { width: 390, height: 844 }, async (page) => {
    await page.click('.topbar-menu');
    await page.waitForSelector('.drawer-panel');
    await page.waitForTimeout(450);
  });
  await capture('mobile-sync-modal', { width: 390, height: 844 }, async (page) => {
    await page.click('.topbar-menu');
    await page.waitForSelector('.drawer-panel');
    await page.waitForTimeout(300);
    await page.click('.drawer-panel .sidebar-sync-btn');
    await page.waitForSelector('.sync-modal');
    await page.waitForTimeout(900);
  });
}

await browser.close();
