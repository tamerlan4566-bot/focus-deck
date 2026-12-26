import { describe, expect, it } from 'vitest';
import { HLC, compareStamp, docDigest, maxStamp, mergeDocs, mergeEntity } from './crdt';
import { createBlankDoc, createSeedDoc } from './seed';
import type { LinkItem, PlanItem, Settings, WorkspaceDoc } from '../types';

function makeHlc(device: string, startMs = 1_700_000_000_000) {
  const hlc = new HLC(device);
  hlc.lastMs = startMs;
  return hlc;
}

function stampAt(ms: number, counter = 0, device = 'dev-a'): string {
  return `${ms}:${counter.toString(36)}:${device}`;
}

function link(id: string, fields: Partial<LinkItem>, meta: Record<string, string>): LinkItem {
  return {
    id,
    url: 'https://example.com',
    title: 'Example',
    domain: 'example.com',
    status: 'queued',
    tags: [],
    notes: '',
    progress: 0,
    topic: 'Другое',
    createdAt: 1,
    updatedAt: 1,
    ...fields,
    _m: meta,
  };
}

function settings(fields: Partial<Settings>, meta: Record<string, string>): Settings {
  return {
    focusMin: 25,
    breakMin: 5,
    longBreakMin: 15,
    sessionsBeforeLongBreak: 4,
    autoStartBreaks: false,
    autoStartFocus: false,
    dailyGoal: 6,
    sound: 'rain',
    volume: 0.35,
    quiet: false,
    externalApp: { name: 'Obsidian', url: 'https://obsidian.md' },
    radarAuto: true,
    ...fields,
    _m: meta,
  };
}

describe('HLC', () => {
  it('produces strictly increasing stamps even within the same millisecond', () => {
    const hlc = makeHlc('dev-a');
    const a = hlc.next();
    const b = hlc.next();
    const c = hlc.next();
    expect(compareStamp(b, a)).toBe(1);
    expect(compareStamp(c, b)).toBe(1);
    expect(HLC.parse(a)?.device).toBe('dev-a');
  });

  it('observes remote stamps and advances its wall clock past them', () => {
    const hlc = makeHlc('dev-b', 1000);
    hlc.observe(stampAt(9_999_999, 0, 'remote'));
    const next = hlc.next();
    const parsed = HLC.parse(next)!;
    expect(parsed.ms).toBeGreaterThanOrEqual(9_999_999);
    expect(parsed.device).toBe('dev-b');
  });

  it('observes every stamp in a document', () => {
    const hlc = makeHlc('dev-b', 1000);
    const doc = createSeedDoc(makeHlc('seed-dev', 5_000_000), 5_000_000);
    hlc.observeDoc(doc);
    expect(hlc.lastMs).toBeGreaterThanOrEqual(5_000_000);
  });

  it('parses malformed stamps as null', () => {
    expect(HLC.parse('nonsense')).toBeNull();
    expect(HLC.parse('abc:1:dev')).toBeNull();
  });
});

describe('compareStamp', () => {
  it('orders by wall time, then counter, then device id', () => {
    expect(compareStamp(stampAt(10, 0, 'a'), stampAt(9, 9, 'z'))).toBe(1);
    expect(compareStamp(stampAt(10, 1, 'a'), stampAt(10, 0, 'z'))).toBe(1);
    expect(compareStamp(stampAt(10, 0, 'b'), stampAt(10, 0, 'a'))).toBe(1);
    expect(compareStamp(stampAt(10, 0, 'a'), stampAt(10, 0, 'a'))).toBe(0);
  });

  it('treats missing stamps as oldest and maxStamp picks the newest', () => {
    expect(compareStamp(undefined, stampAt(1))).toBe(-1);
    expect(compareStamp(stampAt(1), undefined)).toBe(1);
    expect(compareStamp(undefined, undefined)).toBe(0);
    expect(maxStamp(stampAt(1), stampAt(2))).toBe(stampAt(2));
    expect(maxStamp(undefined, stampAt(2))).toBe(stampAt(2));
    expect(maxStamp(stampAt(2), undefined)).toBe(stampAt(2));
  });
});

describe('mergeEntity', () => {
  it('merges concurrent edits field-by-field (LWW per field)', () => {
    const base = { url: 'https://a.test', title: 'Base', progress: 0, createdAt: 1 };
    const meta = { url: stampAt(1), title: stampAt(1), progress: stampAt(1), createdAt: stampAt(1) };
    const local = link('l1', { ...base, title: 'Local title', _m: {} } as Partial<LinkItem>, {
      ...meta,
      title: stampAt(10, 0, 'dev-a'),
    });
    const remote = link('l1', { ...base, progress: 40, _m: {} } as Partial<LinkItem>, {
      ...meta,
      progress: stampAt(9, 0, 'dev-b'),
    });
    const merged = mergeEntity(local, remote)!;
    expect(merged.title).toBe('Local title');
    expect(merged.progress).toBe(40);
    expect(merged.url).toBe('https://a.test');
  });

  it('lets the newer stamp win on the same field', () => {
    const local = link('l1', { title: 'Old', _m: {} } as Partial<LinkItem>, { title: stampAt(5, 0, 'dev-a') });
    const remote = link('l1', { title: 'New', _m: {} } as Partial<LinkItem>, { title: stampAt(6, 0, 'dev-a') });
    expect(mergeEntity(local, remote)!.title).toBe('New');
    expect(mergeEntity(remote, local)!.title).toBe('New');
  });

  it('breaks ties deterministically by device id', () => {
    const local = link('l1', { title: 'From A', _m: {} } as Partial<LinkItem>, { title: stampAt(5, 2, 'dev-a') });
    const remote = link('l1', { title: 'From B', _m: {} } as Partial<LinkItem>, { title: stampAt(5, 2, 'dev-b') });
    expect(mergeEntity(local, remote)!.title).toBe('From B');
    expect(mergeEntity(remote, local)!.title).toBe('From B');
  });

  it('remove-wins: a tombstone beats concurrent field edits from the other side', () => {
    const alive = link('l1', { title: 'Still editing', _m: {} } as Partial<LinkItem>, { title: stampAt(50, 0, 'dev-a') });
    const tomb = { id: 'l1', _m: {}, _x: stampAt(10, 0, 'dev-b') } as unknown as LinkItem;
    const a = mergeEntity(alive, tomb)!;
    const b = mergeEntity(tomb, alive)!;
    expect(a._x).toBeTruthy();
    expect(b._x).toBeTruthy();
    expect(a.title).toBeUndefined();
    expect((a as unknown as Record<string, unknown>).title).toBeUndefined();
  });

  it('keeps tombstones when both sides deleted', () => {
    const t1 = { id: 'l1', _m: {}, _x: stampAt(1, 0, 'a') } as unknown as LinkItem;
    const t2 = { id: 'l1', _m: {}, _x: stampAt(2, 0, 'b') } as unknown as LinkItem;
    expect(mergeEntity(t1, t2)!._x).toBe(stampAt(2, 0, 'b'));
  });

  it('returns the other side when one side is missing', () => {
    const only = link('l1', { title: 'Only', _m: {} } as Partial<LinkItem>, { title: stampAt(1) });
    expect(mergeEntity(undefined, only)).toMatchObject({ id: 'l1', title: 'Only' });
    expect(mergeEntity(only, undefined)).toMatchObject({ id: 'l1', title: 'Only' });
    expect(mergeEntity(undefined, undefined)).toBeUndefined();
  });
});

describe('mergeDocs', () => {
  const allFields: Array<keyof LinkItem> = ['url', 'title', 'domain', 'status', 'tags', 'notes', 'progress', 'topic', 'createdAt', 'updatedAt'];
  const fullMeta = (base: string, overrides: Record<string, string> = {}) => {
    const meta: Record<string, string> = {};
    for (const key of allFields) meta[key] = base;
    return { ...meta, ...overrides };
  };
  function docA(): WorkspaceDoc {
    const doc = createBlankDoc();
    doc.links.a = link('a', { title: 'Alpha', progress: 10 }, fullMeta(stampAt(1, 0, 'seed'), { title: stampAt(10, 0, 'dev-a'), progress: stampAt(10, 0, 'dev-a') }));
    doc.links.b = link('b', { title: 'Beta' }, fullMeta(stampAt(1, 0, 'seed'), { title: stampAt(10, 0, 'dev-a') }));
    doc.settings = settings({ focusMin: 30, dailyGoal: 6 }, { focusMin: stampAt(10, 0, 'dev-a') });
    return doc;
  }
  function docB(): WorkspaceDoc {
    const doc = createBlankDoc();
    doc.links.a = link('a', { title: 'Alpha', progress: 70 }, fullMeta(stampAt(1, 0, 'seed'), { title: stampAt(9, 0, 'dev-b'), progress: stampAt(12, 0, 'dev-b') }));
    doc.links.c = link('c', { title: 'Gamma' }, fullMeta(stampAt(8, 0, 'dev-b')));
    doc.links.b = { id: 'b', _m: {}, _x: stampAt(20, 0, 'dev-b') } as unknown as LinkItem;
    const planMeta = { title: stampAt(5), done: stampAt(5), pomodoros: stampAt(5), donePomodoros: stampAt(5), createdAt: stampAt(5), updatedAt: stampAt(5) };
    doc.plan.p1 = { id: 'p1', title: 'Plan', done: true, pomodoros: 1, donePomodoros: 1, createdAt: 1, updatedAt: 2, _m: planMeta } as PlanItem;
    doc.settings = settings({ focusMin: 50, dailyGoal: 8, quiet: true }, {
      focusMin: stampAt(11, 0, 'dev-b'),
      dailyGoal: stampAt(11, 0, 'dev-b'),
      quiet: stampAt(3, 0, 'dev-b'),
    });
    return doc;
  }

  it('converges to the same document in both directions (commutative)', () => {
    const a = docA();
    const b = docB();
    const ab = mergeDocs(a, b).doc;
    const ba = mergeDocs(b, a).doc;
    expect(ab).toEqual(ba);
    expect(docDigest(ab)).toBe(docDigest(ba));
  });

  it('combines non-conflicting changes and resolves conflicts per field', () => {
    const merged = mergeDocs(docA(), docB()).doc;
    expect(Object.keys(merged.links).sort()).toEqual(['a', 'b', 'c']);
    expect(merged.links.a.title).toBe('Alpha');
    expect(merged.links.a.progress).toBe(70);
    expect(merged.links.b._x).toBeTruthy();
    expect(merged.links.c.title).toBe('Gamma');
    expect(merged.plan.p1.done).toBe(true);
    expect(merged.settings.focusMin).toBe(50);
    expect(merged.settings.dailyGoal).toBe(8);
    expect(merged.settings.quiet).toBe(true);
  });

  it('is idempotent: merging a document with itself changes nothing', () => {
    const a = docA();
    const res = mergeDocs(a, a);
    expect(res.localChanged).toBe(false);
    expect(res.remoteChanged).toBe(false);
    expect(res.doc).toEqual(a);
  });

  it('reports which sides changed', () => {
    const a = docA();
    const b = docB();
    const ab = mergeDocs(a, b);
    expect(ab.localChanged).toBe(true);
    expect(ab.remoteChanged).toBe(true);
  });

  it('keeps unstamped settings keys instead of dropping them', () => {
    const local = settings({ focusMin: 25, breakMin: 7 }, { focusMin: stampAt(1, 0, 'seed') });
    const remote = settings({ focusMin: 40, breakMin: 5 }, {
      focusMin: stampAt(5, 0, 'dev-b'),
    });
    delete (local as unknown as Record<string, unknown>).sound;
    const doc = createBlankDoc();
    doc.settings = local;
    const other = createBlankDoc();
    other.settings = remote;
    const merged = mergeDocs(doc, other).doc;
    expect(merged.settings.breakMin).toBe(7);
    expect(merged.settings.focusMin).toBe(40);
    expect((merged.settings as unknown as Record<string, unknown>).sound).toBe('rain');
  });

  it('merges connected apps per field and tolerates legacy docs without apps', () => {
    const a = createBlankDoc();
    const b = createBlankDoc();
    // Legacy 1.0.x document: no `apps` key at all.
    delete (b as unknown as Record<string, unknown>).apps;
    a.apps.one = {
      id: 'one',
      name: 'AI Tracker',
      url: 'http://127.0.0.1:8080/',
      createdAt: 1,
      updatedAt: 2,
      _m: { name: stampAt(10, 0, 'a'), url: stampAt(10, 0, 'a'), updatedAt: stampAt(10, 0, 'a') },
    };
    const ab = mergeDocs(a, b).doc;
    expect(ab.apps.one.name).toBe('AI Tracker');

    // Concurrent edits to different fields (name on A, url on B) both survive.
    const a2 = structuredClone(ab);
    const b2 = structuredClone(ab);
    a2.apps.one.name = 'AI Tracker Pro';
    a2.apps.one._m.name = stampAt(20, 0, 'a');
    b2.apps.one.url = 'http://127.0.0.1:9090/';
    b2.apps.one._m.url = stampAt(21, 0, 'b');
    const merged = mergeDocs(a2, b2).doc;
    expect(merged.apps.one.name).toBe('AI Tracker Pro');
    expect(merged.apps.one.url).toBe('http://127.0.0.1:9090/');
    // Commutative.
    expect(mergeDocs(b2, a2).doc).toEqual(merged);
  });

  it('removing a connected app wins over concurrent edits', () => {
    const base = createBlankDoc();
    base.apps.two = {
      id: 'two',
      name: 'Notes',
      url: 'https://notes.example.com',
      createdAt: 1,
      updatedAt: 1,
      _m: { name: stampAt(10, 0, 'seed'), url: stampAt(10, 0, 'seed') },
    };
    const edited = structuredClone(base);
    edited.apps.two.url = 'https://notes.example.com/v2';
    edited.apps.two._m.url = stampAt(15, 0, 'a');
    const removed = structuredClone(base);
    removed.apps.two._x = stampAt(30, 0, 'b');
    const merged = mergeDocs(edited, removed).doc;
    expect(merged.apps.two._x).toBe(stampAt(30, 0, 'b'));
    // Remove-wins tombstones carry no payload, regardless of merge order.
    expect(merged.apps.two.url).toBeUndefined();
    expect(mergeDocs(removed, edited).doc.apps.two).toEqual(merged.apps.two);
  });

  it('three-way concurrent edits converge (associative)', () => {
    const base = createBlankDoc();
    const mk = (device: string, ms: number, title: string) => {
      const d = createBlankDoc();
      d.links.x = link('x', { title, _m: {} } as Partial<LinkItem>, { title: stampAt(ms, 0, device) });
      return d;
    };
    const a = mk('dev-a', 10, 'A');
    const b = mk('dev-b', 12, 'B');
    const c = mk('dev-c', 11, 'C');
    const left = mergeDocs(mergeDocs(a, b).doc, c).doc;
    const right = mergeDocs(a, mergeDocs(b, c).doc).doc;
    expect(left).toEqual(right);
    expect(left.links.x.title).toBe('B');
  });
});
