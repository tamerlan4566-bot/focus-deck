import { describe, expect, it } from 'vitest';
import { buildBackup, linksToCsv, parseBackup } from './export';
import { HLC } from './crdt';
import { createSeedDoc } from './seed';

const NOW = Date.UTC(2026, 11, 23, 12, 0, 0);
const CODE = '4JYE-ZQ07-D60E-8G0B-2E0K-6BPT';

describe('backup export / import', () => {
  it('round-trips a seed workspace through a backup file', () => {
    const doc = createSeedDoc((Object.assign(new HLC('dev-export-01'), { lastMs: NOW - 86_400_000 })), NOW);
    const raw = buildBackup(doc, CODE);
    const parsed = JSON.parse(raw);
    expect(parsed.app).toBe('focus-deck');
    expect(parsed.version).toBe(1);
    expect(parsed.workspaceCode).toBe(CODE);
    const imported = parseBackup(raw);
    expect(imported.doc).toEqual(doc);
    expect(imported.workspaceCode).toBe(CODE);
  });

  it('accepts a bare document without the wrapper', () => {
    const doc = createSeedDoc((Object.assign(new HLC('dev-export-02'), { lastMs: NOW - 1000 })), NOW);
    const imported = parseBackup(JSON.stringify(doc));
    expect(imported.doc.links).toEqual(doc.links);
    expect(imported.workspaceCode).toBeNull();
  });

  it('fills missing settings with defaults for older backups', () => {
    const doc = createSeedDoc((Object.assign(new HLC('dev-export-03'), { lastMs: NOW - 1000 })), NOW) as unknown as Record<string, unknown>;
    const partial = JSON.parse(JSON.stringify(doc));
    delete partial.settings.focusMin;
    delete partial.settings._m;
    delete partial.settings.externalApp;
    const imported = parseBackup(JSON.stringify(partial));
    expect(imported.doc.settings.focusMin).toBe(25);
    expect(imported.doc.settings.externalApp.name).toBe('Obsidian');
    expect(imported.doc.settings._m).toEqual({});
  });

  it('upgrades 1.0.x backups without connected apps and keeps newer ones', () => {
    const doc = createSeedDoc(Object.assign(new HLC('dev-export-04'), { lastMs: NOW - 1000 }), NOW);
    const legacy = JSON.parse(JSON.stringify(doc));
    delete legacy.apps;
    legacy.settings.externalApp = { name: 'AI Tracker', url: 'http://127.0.0.1:8080/' };
    const upgraded = parseBackup(JSON.stringify(legacy));
    const apps = Object.values(upgraded.doc.apps).filter((a) => !a._x);
    expect(apps).toHaveLength(1);
    expect(apps[0].id).toBe('app-default');
    expect(apps[0].name).toBe('AI Tracker');
    expect(apps[0].url).toBe('http://127.0.0.1:8080/');

    // A 1.1 document keeps its own apps untouched through a backup round-trip.
    expect(Object.keys(parseBackup(buildBackup(doc, CODE)).doc.apps).length).toBeGreaterThan(0);
    expect(parseBackup(buildBackup(doc, CODE)).doc.apps).toEqual(doc.apps);
  });

  it('rejects invalid files with clear errors', () => {
    expect(() => parseBackup('not json')).toThrow('JSON');
    expect(() => parseBackup('null')).toThrow();
    expect(() => parseBackup('{"hello":"world"}')).toThrow('Focus Deck');
    expect(() => parseBackup(JSON.stringify({ doc: { schema: 2, links: {} } }))).toThrow('Focus Deck');
  });
});

describe('links CSV export', () => {
  it('starts with a UTF-8 BOM and escapes quotes and newlines', () => {
    const doc = createSeedDoc((Object.assign(new HLC('dev-export-04'), { lastMs: NOW - 1000 })), NOW);
    const csv = linksToCsv(doc);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    const lines = csv.slice(1).split('\r\n');
    expect(lines[0]).toContain('"Название"');
    expect(lines[0]).toContain('"URL"');
    expect(lines).toHaveLength(1 + Object.values(doc.links).filter((l) => !l._x).length);
  });

  it('quotes notes containing double quotes and skips deleted links', () => {
    const doc = createSeedDoc((Object.assign(new HLC('dev-export-05'), { lastMs: NOW - 1000 })), NOW);
    const first = Object.values(doc.links)[0];
    first.notes = 'Он сказал "привет"\nи ушёл';
    doc.links.dead = { ...first, id: 'dead', _m: {}, _x: '1:0:dev' };
    const csv = linksToCsv(doc);
    expect(csv).toContain('"Он сказал ""привет"" и ушёл"');
    expect(csv).not.toContain('dead');
  });
});
