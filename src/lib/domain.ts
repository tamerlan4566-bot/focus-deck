export function normalizeUrl(raw: string): string {
  const value = raw.trim();
  if (!value) return '';
  if (/^https?:\/\//i.test(value)) return value;
  if (/^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i.test(value) || value.startsWith('localhost')) {
    return `https://${value}`;
  }
  return value;
}

/**
 * Normalizes addresses for connected apps: unlike links, local tools like
 * `127.0.0.1:8080` or `localhost:3000` should default to http://, not https://.
 */
export function normalizeAppUrl(raw: string): string {
  const value = raw.trim();
  if (!value) return '';
  if (/^https?:\/\//i.test(value)) return value;
  const local = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?(\/.*)?$/i.test(value)
    || /^(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})(:\d+)?(\/.*)?$/.test(value);
  if (local) return `http://${value}`;
  if (/^[a-z0-9.-]+\.[a-z]{2,}(:\d+)?(\/.*)?$/i.test(value)) return `https://${value}`;
  return value;
}

export function isValidHttpUrl(raw: string): boolean {
  try {
    const url = new URL(normalizeUrl(raw));
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

export function domainOf(raw: string): string {
  try {
    const normalized = normalizeUrl(raw);
    const host = new URL(normalized).hostname.toLowerCase();
    return host.replace(/^www\./, '');
  } catch {
    return '';
  }
}

export function titleFromUrl(raw: string): string {
  try {
    const url = new URL(normalizeUrl(raw));
    const host = url.hostname.replace(/^www\./, '');
    const path = decodeURIComponent(url.pathname).replace(/\/+$/, '');
    if (path && path !== '') {
      const last = path.split('/').filter(Boolean).pop() || '';
      const pretty = last
        .replace(/\.(html?|php|aspx?)$/i, '')
        .replace(/[-_]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (pretty && pretty.length > 2 && !/^\d+$/.test(pretty)) {
        return `${pretty.charAt(0).toUpperCase()}${pretty.slice(1)} — ${host}`;
      }
    }
    return host;
  } catch {
    return raw;
  }
}

export function monogramOf(value: string): string {
  const clean = value.replace(/^www\./, '').trim();
  if (!clean) return '•';
  return clean.charAt(0).toUpperCase();
}

export function faviconUrl(domain: string): string {
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=64`;
}
