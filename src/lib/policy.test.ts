import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const policy = require('../../electron/policy.cjs') as {
  parseUrl(value: unknown): URL | null;
  isHttpUrl(value: unknown): boolean;
  isAllowedGuestRequest(value: unknown): boolean;
  isAllowedGuestFrameNavigation(value: unknown, isMainFrame: boolean): boolean;
  isAllowedPairUrl(value: unknown): boolean;
  osKind(platform: string): string;
  safeFileName(name: unknown, fallback: string): string;
};

describe('electron security policy: external URLs', () => {
  it('accepts only http(s) URLs', () => {
    expect(policy.isHttpUrl('https://example.com/a?b=1')).toBe(true);
    expect(policy.isHttpUrl('http://127.0.0.1:8080/')).toBe(true);
    expect(policy.isHttpUrl('  https://example.com  ')).toBe(true);
    expect(policy.isHttpUrl('file:///C:/Windows/win.ini')).toBe(false);
    expect(policy.isHttpUrl('javascript:alert(1)')).toBe(false);
    expect(policy.isHttpUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
    expect(policy.isHttpUrl('ftp://example.com/file')).toBe(false);
    expect(policy.isHttpUrl('mailto:user@example.com')).toBe(false);
    expect(policy.isHttpUrl('https://example.com/' + 'a'.repeat(9000))).toBe(false);
    expect(policy.isHttpUrl('')).toBe(false);
    expect(policy.isHttpUrl(null)).toBe(false);
    expect(policy.isHttpUrl(42)).toBe(false);
  });
});

describe('electron security policy: guest session allowlists', () => {
  it('allows web, websocket and in-memory schemes for guest requests', () => {
    for (const url of [
      'https://example.com/',
      'http://127.0.0.1:8080/app',
      'wss://example.com/socket',
      'ws://127.0.0.1:9000/socket',
      'data:image/png;base64,AAAA',
      'blob:https://example.com/1234',
      'about:blank',
    ]) {
      expect(policy.isAllowedGuestRequest(url), url).toBe(true);
    }
  });

  it('blocks local files and privileged or unknown schemes for guest requests', () => {
    for (const url of [
      'file:///C:/Windows/win.ini',
      'file:///etc/passwd',
      'ftp://example.com/file',
      'chrome://settings',
      'devtools://devtools/bundled/inspector.html',
      'javascript:alert(1)',
      'shell:startup',
      'not a url',
      '',
      undefined,
    ]) {
      expect(policy.isAllowedGuestRequest(url), String(url)).toBe(false);
    }
  });

  it('keeps the main frame on http(s) and lets sub-frames use inert schemes only', () => {
    expect(policy.isAllowedGuestFrameNavigation('https://example.com/', true)).toBe(true);
    expect(policy.isAllowedGuestFrameNavigation('about:blank', true)).toBe(false);
    expect(policy.isAllowedGuestFrameNavigation('about:blank', false)).toBe(true);
    expect(policy.isAllowedGuestFrameNavigation('about:srcdoc', false)).toBe(true);
    expect(policy.isAllowedGuestFrameNavigation('data:text/html,hi', false)).toBe(true);
    expect(policy.isAllowedGuestFrameNavigation('blob:https://example.com/abc', false)).toBe(true);
    expect(policy.isAllowedGuestFrameNavigation('file:///etc/passwd', false)).toBe(false);
    expect(policy.isAllowedGuestFrameNavigation('javascript:alert(1)', false)).toBe(false);
    expect(policy.isAllowedGuestFrameNavigation('filesystem:https://example.com/x', false)).toBe(false);
  });
});

describe('electron security policy: pairing links', () => {
  it('allows GitHub Pages, github.com and local previews only', () => {
    expect(policy.isAllowedPairUrl('https://tamerlan4566-bot.github.io/focus-deck/#pair=ABCD')).toBe(true);
    expect(policy.isAllowedPairUrl('https://other.github.io/app/')).toBe(true);
    expect(policy.isAllowedPairUrl('https://github.com/tamerlan4566-bot/focus-deck/releases')).toBe(true);
    expect(policy.isAllowedPairUrl('http://127.0.0.1:4180/#pair=ABCD')).toBe(true);
    expect(policy.isAllowedPairUrl('http://localhost:5173/#pair=ABCD')).toBe(true);
    expect(policy.isAllowedPairUrl('http://tamerlan4566-bot.github.io/focus-deck/')).toBe(false);
    expect(policy.isAllowedPairUrl('https://evil.example/focus-deck/')).toBe(false);
    expect(policy.isAllowedPairUrl('https://github.io.evil.example/')).toBe(false);
    expect(policy.isAllowedPairUrl('file:///C:/focus-deck/index.html')).toBe(false);
    expect(policy.isAllowedPairUrl('javascript:alert(1)')).toBe(false);
  });
});

describe('electron security policy: helpers', () => {
  it('maps process.platform to the UI OS kind', () => {
    expect(policy.osKind('win32')).toBe('windows');
    expect(policy.osKind('linux')).toBe('linux');
    expect(policy.osKind('darwin')).toBe('macos');
    expect(policy.osKind('freebsd')).toBe('unknown');
  });

  it('sanitises export file names', () => {
    expect(policy.safeFileName('backup.json', 'fallback.json')).toBe('backup.json');
    expect(policy.safeFileName('../../etc/passwd', 'fallback.json')).toBe('passwd');
    expect(policy.safeFileName('a<b>c:d"e|f?g*h.txt', 'fallback.json')).toBe('abcdefgh.txt');
    expect(policy.safeFileName('', 'fallback.json')).toBe('fallback.json');
    expect(policy.safeFileName(null, 'fallback.json')).toBe('fallback.json');
    expect(policy.safeFileName('a'.repeat(300) + '.json', 'fallback.json').length).toBeLessThanOrEqual(120);
  });
});
