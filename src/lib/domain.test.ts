import { describe, expect, it } from 'vitest';
import { isValidHttpUrl, normalizeAppUrl, titleFromUrl } from './domain';

describe('normalizeAppUrl', () => {
  it('keeps explicit http and https URLs as-is', () => {
    expect(normalizeAppUrl('http://127.0.0.1:8080/')).toBe('http://127.0.0.1:8080/');
    expect(normalizeAppUrl('https://example.com/app')).toBe('https://example.com/app');
    expect(normalizeAppUrl('  HTTPS://Example.com  ')).toBe('HTTPS://Example.com');
  });

  it('defaults local hosts and private LAN addresses to http', () => {
    expect(normalizeAppUrl('127.0.0.1:8080')).toBe('http://127.0.0.1:8080');
    expect(normalizeAppUrl('localhost:3000/notes')).toBe('http://localhost:3000/notes');
    expect(normalizeAppUrl('192.168.1.20:8080')).toBe('http://192.168.1.20:8080');
    expect(normalizeAppUrl('10.0.0.5')).toBe('http://10.0.0.5');
    expect(normalizeAppUrl('172.20.0.4:5000')).toBe('http://172.20.0.4:5000');
    expect(normalizeAppUrl('[::1]:5173')).toBe('http://[::1]:5173');
  });

  it('defaults public domains to https', () => {
    expect(normalizeAppUrl('linear.app')).toBe('https://linear.app');
    expect(normalizeAppUrl('figma.com/files')).toBe('https://figma.com/files');
  });

  it('rejects non-http schemes instead of rewriting them', () => {
    expect(isValidHttpUrl(normalizeAppUrl('javascript:alert(1)'))).toBe(false);
    expect(isValidHttpUrl(normalizeAppUrl('file:///C:/secret.txt'))).toBe(false);
    expect(isValidHttpUrl(normalizeAppUrl('data:text/html,hi'))).toBe(false);
    expect(normalizeAppUrl('')).toBe('');
  });
});

describe('titleFromUrl for app names', () => {
  it('falls back to the host when there is no path', () => {
    expect(titleFromUrl('http://127.0.0.1:8080/')).toBe('127.0.0.1');
    expect(titleFromUrl('https://tracker.example.com/')).toBe('tracker.example.com');
  });
});
