import type { BrowserHistoryEntry, BrowserState } from '../types';
import { domainOf, isValidHttpUrl, normalizeAppUrl, titleFromUrl } from './domain';

export const BROWSER_HISTORY_LIMIT = 200;
export const BROWSER_STACK_LIMIT = 100;

export type BrowserUrlResult = { ok: true; url: string } | { ok: false; error: string };

/**
 * Turns address-bar input into a safe http(s) URL.
 * Public hosts default to https://, local tools (localhost / 127.0.0.1 / LAN) default to http://.
 */
export function prepareBrowserUrl(raw: string): BrowserUrlResult {
  const value = (raw || '').trim();
  if (!value) return { ok: false, error: 'Введите адрес сайта — например, example.com' };
  if (/\s/.test(value)) return { ok: false, error: 'Адрес не должен содержать пробелы. Например: example.com' };
  // `host:port` (localhost:3000, 127.0.0.1:8080, example.com:8443) is an address, not a URL scheme.
  const hostWithPort = /^[a-z0-9.-]+:\d+([/?#].*)?$/i.test(value);
  if (!hostWithPort && /^[a-z][a-z0-9+.-]*:/i.test(value) && !/^https?:/i.test(value)) {
    return { ok: false, error: 'Поддерживаются только адреса http:// и https://' };
  }
  const normalized = normalizeAppUrl(value);
  if (!isValidHttpUrl(normalized)) {
    return { ok: false, error: 'Введите адрес сайта — например, example.com или http://127.0.0.1:8080/' };
  }
  try {
    const parsed = new URL(normalized);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, error: 'Поддерживаются только адреса http:// и https://' };
    }
    return { ok: true, url: parsed.toString() };
  } catch {
    return { ok: false, error: 'Не удалось разобрать адрес' };
  }
}

export function isBrowserUrl(value: unknown): value is string {
  if (typeof value !== 'string' || !value) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function cleanBrowserTitle(title: unknown, fallbackUrl: string): string {
  const text = typeof title === 'string' ? title.replace(/\s+/g, ' ').trim() : '';
  const base = text || titleFromUrl(fallbackUrl);
  return base.slice(0, 160);
}

export function createBrowserState(): BrowserState {
  return { open: false, home: false, target: null, navSeq: 0, url: null, title: '', stack: [], index: -1, landed: true };
}

/** Restores the local browser session from SQLite / IndexedDB without trusting its shape. */
export function sanitizeBrowserState(raw: unknown): BrowserState {
  const base = createBrowserState();
  if (!raw || typeof raw !== 'object') return base;
  const source = raw as Partial<BrowserState>;
  let target = isBrowserUrl(source.target) ? source.target : null;
  let url = isBrowserUrl(source.url) ? source.url : null;
  if (!url && target) url = target;
  if (url && !target) target = url;
  const stack: string[] = [];
  if (Array.isArray(source.stack)) {
    for (const item of source.stack) {
      if (isBrowserUrl(item) && stack[stack.length - 1] !== item) stack.push(item);
      if (stack.length >= BROWSER_STACK_LIMIT) break;
    }
  }
  if (stack.length === 0 && url) stack.push(url);
  let index = Number.isFinite(source.index) ? Math.round(source.index as number) : stack.length - 1;
  index = stack.length ? Math.min(stack.length - 1, Math.max(0, index)) : -1;
  const navSeq = Number.isFinite(source.navSeq) ? Math.max(0, Math.round(source.navSeq as number)) : 0;
  return {
    open: source.open === true,
    // The start page can only be "on top of" a non-empty stack; without one it is just the start page.
    home: source.home === true && stack.length > 0 && !url && !target,
    target,
    navSeq,
    url,
    title: typeof source.title === 'string' ? source.title.slice(0, 160) : '',
    stack,
    index,
    landed: source.landed !== false,
  };
}

export function sanitizeBrowserHistory(raw: unknown): BrowserHistoryEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: BrowserHistoryEntry[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as Partial<BrowserHistoryEntry>;
    if (!isBrowserUrl(entry.url) || seen.has(entry.url)) continue;
    seen.add(entry.url);
    out.push({
      url: entry.url,
      title: cleanBrowserTitle(entry.title, entry.url),
      host: domainOf(entry.url),
      visitedAt: Number.isFinite(entry.visitedAt) ? (entry.visitedAt as number) : 0,
    });
    if (out.length >= BROWSER_HISTORY_LIMIT) break;
  }
  return out;
}

/** Adds (or refreshes) a visited page and moves it to the top of the recents list. */
export function pushBrowserVisit(history: BrowserHistoryEntry[], url: string, title?: string, visitedAt?: number): BrowserHistoryEntry[] {
  if (!isBrowserUrl(url)) return history;
  const now = Number.isFinite(visitedAt) ? (visitedAt as number) : Date.now();
  const existing = history.find((entry) => entry.url === url);
  const hasRealTitle = typeof title === 'string' && title.trim().length > 0;
  const nextTitle = hasRealTitle ? cleanBrowserTitle(title, url) : existing ? existing.title : cleanBrowserTitle('', url);
  const entry: BrowserHistoryEntry = {
    url,
    title: nextTitle,
    host: domainOf(url),
    visitedAt: now,
  };
  const rest = history.filter((item) => item.url !== url);
  return [entry, ...rest].slice(0, BROWSER_HISTORY_LIMIT);
}

export function removeBrowserVisit(history: BrowserHistoryEntry[], url: string): BrowserHistoryEntry[] {
  return history.filter((entry) => entry.url !== url);
}

export interface BrowserStackState {
  stack: string[];
  index: number;
}

/**
 * Keeps our own navigation stack in sync with the page URL:
 * moving to the previous / next entry is treated as back / forward,
 * anything else truncates the forward history and becomes the new top.
 */
export function syncBrowserStack(state: BrowserStackState, url: string): BrowserStackState {
  if (!isBrowserUrl(url)) return state;
  const stack = state.stack.length ? [...state.stack] : [];
  const index = stack.length ? Math.min(stack.length - 1, Math.max(0, state.index)) : -1;
  if (index >= 0 && stack[index] === url) return { stack, index };
  if (index - 1 >= 0 && stack[index - 1] === url) return { stack, index: index - 1 };
  if (index + 1 < stack.length && stack[index + 1] === url) return { stack, index: index + 1 };
  const next = stack.slice(0, index + 1);
  next.push(url);
  while (next.length > BROWSER_STACK_LIMIT) next.shift();
  return { stack: next, index: next.length - 1 };
}

/** Moving back (-1) or forward (+1) inside our stack; returns null when there is nowhere to go. */
export function stepBrowserStack(state: BrowserStackState, delta: -1 | 1): { stack: string[]; index: number; url: string } | null {
  if (!state.stack.length) return null;
  const nextIndex = state.index + delta;
  if (nextIndex < 0 || nextIndex >= state.stack.length) return null;
  return { stack: state.stack, index: nextIndex, url: state.stack[nextIndex] };
}
