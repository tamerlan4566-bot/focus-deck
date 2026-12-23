import { describe, expect, it } from 'vitest';
import {
  decryptEnvelope,
  deriveWorkspace,
  encryptDoc,
  formatCode,
  generateWorkspaceCode,
  isWorkspaceDoc,
  isValidCode,
  normalizeCode,
  sha256Hex,
} from './crypto';
import { HLC } from './crdt';
import { createSeedDoc } from './seed';

describe('workspace codes', () => {
  it('normalizes ambiguous characters and separators', () => {
    expect(normalizeCode('abcd-efgh ijkl')).toBe('ABCDEFGH1JK1');
    expect(normalizeCode('o0i1l')).toBe('00111');
  });

  it('formats 24 characters into six groups of four', () => {
    const code = generateWorkspaceCode();
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){5}$/);
    expect(formatCode(code)).toBe(code);
    expect(normalizeCode(code)).toHaveLength(24);
  });

  it('generates distinct high-entropy codes', () => {
    const codes = new Set(Array.from({ length: 50 }, () => generateWorkspaceCode()));
    expect(codes.size).toBe(50);
  });

  it('rejects short codes', () => {
    expect(isValidCode('abc')).toBe(false);
    expect(isValidCode('ABCD-EFGH')).toBe(false);
    expect(isValidCode('ABCD-EFGH-JKMN')).toBe(false);
    expect(isValidCode('ABCD-EFGH-JKMN-PQRS')).toBe(true);
  });
});

describe('deriveWorkspace', () => {
  it('is deterministic and ignores formatting differences', async () => {
    const a = await deriveWorkspace('4JYE-ZQ07-D60E-8G0B-2E0K-6BPT');
    const b = await deriveWorkspace('4jye zq07 d60e 8g0b 2e0k 6bpt');
    expect(a.topic).toBe(b.topic);
    expect(a.topic).toMatch(/^focusdeck\/v2\/[0-9a-f]{40}$/);
    expect(a.normalized).toBe('4JYEZQ07D60E8G0B2E0K6BPT');
  });

  it('produces different topics for different codes', async () => {
    const a = await deriveWorkspace(generateWorkspaceCode());
    const b = await deriveWorkspace(generateWorkspaceCode());
    expect(a.topic).not.toBe(b.topic);
  });

  it('throws on a code that is too short', async () => {
    await expect(deriveWorkspace('ABC')).rejects.toThrow();
  });

  it('hashes sha-256 deterministically', async () => {
    const h = await sha256Hex('focus');
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(await sha256Hex('focus')).toBe(h);
    expect(await sha256Hex('focus2')).not.toBe(h);
  });
});

describe('encryptDoc / decryptEnvelope', () => {
  const code = '4JYE-ZQ07-D60E-8G0B-2E0K-6BPT';

  it('round-trips a full workspace document', async () => {
    const doc = createSeedDoc(Object.assign(new HLC('dev-icon-0001'), { lastMs: Date.UTC(2026, 11, 20, 9, 0, 0) }), Date.UTC(2026, 11, 23, 12, 0, 0));
    const raw = await encryptDoc(doc, code, 'dev-icon-0001');
    const envelope = JSON.parse(raw);
    expect(envelope.v).toBe(2);
    expect(envelope.from).toBe('dev-icon-0001');
    expect(typeof envelope.iv).toBe('string');
    expect(typeof envelope.data).toBe('string');
    const decoded = await decryptEnvelope(raw, code.toLowerCase().replace(/-/g, ' '));
    expect(decoded.doc).toEqual(doc);
    expect(decoded.from).toBe('dev-icon-0001');
  });

  it('does not leak plaintext in the envelope', async () => {
    const doc = createSeedDoc(new HLC('dev-icon-0002'), Date.UTC(2026, 11, 23, 12, 0, 0));
    const raw = await encryptDoc(doc, code, 'dev-icon-0002');
    expect(raw).not.toContain('Linear Method');
    expect(raw).not.toContain('links');
    expect(raw).not.toContain(code);
  });

  it('uses a fresh IV for every message', async () => {
    const doc = createSeedDoc(new HLC('dev-icon-0003'), Date.UTC(2026, 11, 23, 12, 0, 0));
    const a = JSON.parse(await encryptDoc(doc, code, 'dev-a'));
    const b = JSON.parse(await encryptDoc(doc, code, 'dev-a'));
    expect(a.iv).not.toBe(b.iv);
    expect(a.data).not.toBe(b.data);
  });

  it('fails to decrypt with the wrong workspace code', async () => {
    const doc = createSeedDoc(new HLC('dev-icon-0004'), Date.UTC(2026, 11, 23, 12, 0, 0));
    const raw = await encryptDoc(doc, code, 'dev-a');
    const other = generateWorkspaceCode();
    await expect(decryptEnvelope(raw, other)).rejects.toThrow();
  });

  it('fails when ciphertext or IV is tampered with', async () => {
    const doc = createSeedDoc(new HLC('dev-icon-0005'), Date.UTC(2026, 11, 23, 12, 0, 0));
    const raw = await encryptDoc(doc, code, 'dev-a');
    const env = JSON.parse(raw);
    const tamperedData = env.data.slice(0, -4) + (env.data.endsWith('AAAA') ? 'BBBB' : 'AAAA');
    await expect(decryptEnvelope(JSON.stringify({ ...env, data: tamperedData }), code)).rejects.toThrow();
    const iv = env.iv.slice(0, -4) + (env.iv.endsWith('AAAA') ? 'BBBB' : 'AAAA');
    await expect(decryptEnvelope(JSON.stringify({ ...env, iv }), code)).rejects.toThrow();
  });

  it('rejects unsupported envelope versions and malformed JSON', async () => {
    await expect(decryptEnvelope('not json', code)).rejects.toThrow();
    await expect(decryptEnvelope(JSON.stringify({ v: 1, data: 'x', iv: 'y' }), code)).rejects.toThrow();
  });

  it('keeps sync payload compact even with a large document', async () => {
    const doc = createSeedDoc(new HLC('dev-icon-0006'), Date.UTC(2026, 11, 23, 12, 0, 0));
    for (let i = 0; i < 150; i++) {
      doc.finds[`extra-${i}`] = {
        id: `extra-${i}`,
        url: `https://example.com/${i}`,
        title: `Находка ${i}`,
        domain: 'example.com',
        comment: 'Достаточно длинный комментарий про книгу, идею и заметку. '.repeat(6),
        tags: ['книги', 'идеи', 'архив'],
        related: [],
        topic: 'Чтение',
        createdAt: 1,
        updatedAt: 1,
        _m: { title: '1:0:dev', comment: '1:0:dev' },
      };
    }
    const raw = await encryptDoc(doc, code, 'dev-a');
    const plainBytes = new TextEncoder().encode(JSON.stringify(doc)).length;
    expect(raw.length).toBeLessThan(plainBytes / 3);
    expect(raw.length).toBeLessThan(300_000);
  });
});

describe('isWorkspaceDoc', () => {
  it('accepts a valid document and rejects malformed ones', () => {
    const doc = createSeedDoc(new HLC('dev-icon-0007'), Date.UTC(2026, 11, 23, 12, 0, 0));
    expect(isWorkspaceDoc(doc)).toBe(true);
    expect(isWorkspaceDoc(null)).toBe(false);
    expect(isWorkspaceDoc({})).toBe(false);
    expect(isWorkspaceDoc({ ...doc, schema: 1 })).toBe(false);
    expect(isWorkspaceDoc({ ...doc, links: [] })).toBe(false);
    expect(isWorkspaceDoc({ ...doc, settings: {} })).toBe(false);
  });
});
