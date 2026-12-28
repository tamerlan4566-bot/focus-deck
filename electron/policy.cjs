'use strict';

// Pure security policy helpers shared by the Electron main process and unit tests.
// This file has no Electron imports, so it can be required from plain Node / Vitest.
const path = require('node:path');

const MAX_URL_LENGTH = 8192;
const MAX_FILENAME_LENGTH = 120;

// Schemes a guest page may load over the network / memory inside the embedded-app session.
// `file:` is intentionally absent: local files are answered with 403 by the session's file protocol handler.
const GUEST_REQUEST_SCHEMES = new Set(['http:', 'https:', 'ws:', 'wss:', 'data:', 'blob:', 'about:']);
// Sub-frames may also be about:blank / srcdoc / data / blob; the main frame is restricted to http(s).
const GUEST_SUBFRAME_SCHEMES = new Set(['http:', 'https:', 'about:', 'data:', 'blob:']);
const PAIR_HTTP_HOSTS = new Set(['127.0.0.1', 'localhost']);
const PAIR_HTTPS_HOSTS = new Set(['tamerlan4566-bot.github.io', 'github.com']);

/** Parses a URL, rejecting non-strings, empty values and absurdly long inputs. */
function parseUrl(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH) return null;
  try {
    return new URL(trimmed);
  } catch {
    return null;
  }
}

/** Only http:// and https:// are ever allowed to leave the app through the OS browser. */
function isHttpUrl(value) {
  const url = parseUrl(value);
  return !!url && (url.protocol === 'http:' || url.protocol === 'https:');
}

/** Network-level allowlist for requests originating in the embedded-app session. */
function isAllowedGuestRequest(value) {
  const url = parseUrl(value);
  return !!url && GUEST_REQUEST_SCHEMES.has(url.protocol);
}

/** Navigation allowlist for frames inside a guest page. */
function isAllowedGuestFrameNavigation(value, isMainFrame) {
  const url = parseUrl(value);
  if (!url) return false;
  if (isMainFrame) return url.protocol === 'http:' || url.protocol === 'https:';
  return GUEST_SUBFRAME_SCHEMES.has(url.protocol);
}

/** Pairing links may open the public GitHub Pages site over https or a local preview over http. */
function isAllowedPairUrl(value) {
  const url = parseUrl(value);
  if (!url) return false;
  if (url.protocol === 'http:') return PAIR_HTTP_HOSTS.has(url.hostname);
  if (url.protocol === 'https:') return PAIR_HTTPS_HOSTS.has(url.hostname) || url.hostname.endsWith('.github.io');
  return false;
}

/** Maps Node's process.platform to a small cross-platform OS kind used by the UI. */
function osKind(platform) {
  if (platform === 'win32') return 'windows';
  if (platform === 'linux') return 'linux';
  if (platform === 'darwin') return 'macos';
  return 'unknown';
}

/** Strips directories and reserved characters from a user-supplied export file name. */
function safeFileName(name, fallback) {
  const base = typeof name === 'string' ? path.basename(name).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').trim() : '';
  const cleaned = base.slice(0, MAX_FILENAME_LENGTH);
  return cleaned || fallback;
}

module.exports = {
  MAX_URL_LENGTH,
  parseUrl,
  isHttpUrl,
  isAllowedGuestRequest,
  isAllowedGuestFrameNavigation,
  isAllowedPairUrl,
  osKind,
  safeFileName,
};
