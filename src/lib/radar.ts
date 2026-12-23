import { PROXY_URLS } from './meta';
import { sha256Hex } from './crypto';
import { desktopRadarFetch } from './storage';

export interface RadarSnapshot {
  hash: string;
  title: string;
  excerpt: string;
  length: number;
}

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)));
}

export function extractPage(text: string): { title: string; content: string } {
  const titleMatch = text.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const ogMatch = text.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i);
  const title = decodeEntities((ogMatch?.[1] || titleMatch?.[1] || '').replace(/\s+/g, ' ').trim()).slice(0, 160);
  const content = decodeEntities(
    text
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
  );
  return { title, content };
}

export async function buildSnapshot(html: string): Promise<RadarSnapshot> {
  const { title, content } = extractPage(html);
  const trimmed = content.slice(0, 250_000);
  const hash = await sha256Hex(trimmed);
  return {
    hash,
    title,
    excerpt: trimmed.slice(0, 260),
    length: content.length,
  };
}

function withTimeout(ms: number): { signal: AbortSignal; cancel: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return { signal: controller.signal, cancel: () => clearTimeout(timer) };
}

export async function fetchRadarHtml(url: string): Promise<{ html: string; finalUrl: string }> {
  if (typeof window !== 'undefined' && window.focusDeck?.isDesktop) {
    const res = await desktopRadarFetch(url);
    if (!res.ok) throw new Error(`Страница ответила кодом ${res.status}`);
    return { html: res.text, finalUrl: res.finalUrl || url };
  }
  // Browsers cannot read cross-origin HTML directly, so the web build tries public read-only relays.
  let lastError = 'Не удалось получить страницу';
  for (const makeProxy of PROXY_URLS) {
    const { signal, cancel } = withTimeout(14000);
    try {
      const response = await fetch(makeProxy(url), { signal, headers: { Accept: 'text/html,text/plain,*/*' } });
      if (!response.ok) {
        lastError = `Ретранслятор ответил кодом ${response.status}`;
        continue;
      }
      const html = await response.text();
      if (!html || html.length < 40) {
        lastError = 'Пустой ответ страницы';
        continue;
      }
      return { html, finalUrl: url };
    } catch (err) {
      lastError = err instanceof Error && err.name === 'AbortError' ? 'Страница не ответила вовремя' : 'Ретранслятор недоступен';
    } finally {
      cancel();
    }
  }
  throw new Error(lastError);
}
