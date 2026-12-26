import { TOPICS } from './meta';
import { normalizeUrl, titleFromUrl } from './domain';

export interface ParsedBookmark {
  url: string;
  title: string;
  folder: string;
  tags: string[];
  topic: string;
  addedAt?: number;
}

export interface BookmarksParseResult {
  bookmarks: ParsedBookmark[];
  total: number;
  truncated: boolean;
}

const MAX_BOOKMARKS = 5000;

const GENERIC_FOLDERS = new Set([
  'bookmarks',
  'bookmarks bar',
  'bookmarks menu',
  'bookmarks toolbar',
  'other bookmarks',
  'mobile bookmarks',
  'favorites bar',
  'favorites',
  'favourites',
  'закладки',
  'панель закладок',
  'панель инструментов закладок',
  'меню закладок',
  'другие закладки',
  'мобильные закладки',
  'избранное',
  'панель избранного',
]);

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

export function decodeHtmlEntities(input: string): string {
  return input.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi, (match, code: string) => {
    if (code[0] === '#') {
      const num = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      if (Number.isFinite(num) && num > 0 && num <= 0x10ffff) {
        try {
          return String.fromCodePoint(num);
        } catch {
          return match;
        }
      }
      return match;
    }
    return NAMED_ENTITIES[code.toLowerCase()] ?? match;
  });
}

function stripTags(input: string): string {
  return input.replace(/<[^>]*>/g, ' ');
}

function cleanText(input: string): string {
  return decodeHtmlEntities(stripTags(input)).replace(/\s+/g, ' ').trim();
}

function parseAttributes(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) {
    const key = m[1].toLowerCase();
    const value = m[2] ?? m[3] ?? m[4] ?? '';
    attrs[key] = decodeHtmlEntities(value);
  }
  return attrs;
}

function parseAddedAt(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const num = Number(raw.trim());
  if (!Number.isFinite(num) || num <= 0) return undefined;
  const ms = num > 1e12 ? num : num * 1000;
  if (ms < Date.UTC(1995, 0, 1) || ms > Date.now() + 24 * 60 * 60 * 1000) return undefined;
  return Math.round(ms);
}

function topicFromFolder(folder: string): string {
  const lower = folder.trim().toLowerCase();
  if (!lower) return 'Другое';
  const hit = TOPICS.find((t) => t.toLowerCase() === lower);
  return hit || 'Другое';
}

/**
 * Parses the Netscape bookmark file exported by Chrome, Edge, Yandex, Firefox
 * and Safari. Tolerates malformed markup: unknown tags are ignored, links
 * without a valid http(s) URL are skipped.
 */
export function parseBookmarksHtml(html: string): BookmarksParseResult {
  const bookmarks: ParsedBookmark[] = [];
  let total = 0;
  let truncated = false;
  const stack: Array<string | null> = [];
  let pendingFolder: string | null = null;

  const tokenRe = /<\/?dl\b[^>]*>|<h3\b[^>]*>([\s\S]*?)<\/h3\s*>|<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(html))) {
    const token = match[0];
    if (/^<dl\b/i.test(token)) {
      stack.push(pendingFolder);
      pendingFolder = null;
      continue;
    }
    if (/^<\/dl\b/i.test(token)) {
      stack.pop();
      continue;
    }
    if (/^<h3\b/i.test(token)) {
      const name = cleanText(match[1] || '');
      pendingFolder = name && !GENERIC_FOLDERS.has(name.toLowerCase()) ? name : null;
      continue;
    }
    if (/^<a\b/i.test(token)) {
      total += 1;
      if (bookmarks.length >= MAX_BOOKMARKS) {
        truncated = true;
        continue;
      }
      const attrs = parseAttributes(match[2] || '');
      const href = normalizeUrl(attrs.href || '');
      let valid = false;
      try {
        const parsed = new URL(href);
        valid = parsed.protocol === 'http:' || parsed.protocol === 'https:';
      } catch {
        valid = false;
      }
      if (!valid) continue;

      const rawTitle = cleanText(match[3] || '');
      const folder = [...stack].reverse().find((name): name is string => !!name) || '';
      const tags: string[] = [];
      const seen = new Set<string>();
      const pushTag = (raw: string) => {
        const tag = raw.trim().toLowerCase().replace(/^#/, '').replace(/\s+/g, ' ');
        if (!tag || tag.length > 28 || seen.has(tag) || GENERIC_FOLDERS.has(tag)) return;
        seen.add(tag);
        tags.push(tag);
      };
      for (const part of (attrs.tags || '').split(/[,;]/)) pushTag(part);
      if (folder) pushTag(folder);

      bookmarks.push({
        url: href,
        title: (rawTitle || titleFromUrl(href)).slice(0, 140),
        folder,
        tags: tags.slice(0, 8),
        topic: topicFromFolder(folder),
        addedAt: parseAddedAt(attrs.add_date),
      });
    }
  }

  return { bookmarks, total, truncated };
}
