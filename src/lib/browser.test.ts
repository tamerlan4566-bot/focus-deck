import { describe, expect, it } from 'vitest';
import {
  BROWSER_HISTORY_LIMIT,
  createBrowserState,
  prepareBrowserUrl,
  pushBrowserVisit,
  removeBrowserVisit,
  sanitizeBrowserHistory,
  sanitizeBrowserState,
  stepBrowserStack,
  syncBrowserStack,
} from './browser';

describe('built-in browser helpers', () => {
  it('prepareBrowserUrl normalizes public and local addresses', () => {
    expect(prepareBrowserUrl('example.com')).toEqual({ ok: true, url: 'https://example.com/' });
    expect(prepareBrowserUrl('  https://example.com/docs?q=1 ')).toEqual({ ok: true, url: 'https://example.com/docs?q=1' });
    expect(prepareBrowserUrl('127.0.0.1:8080/panel')).toEqual({ ok: true, url: 'http://127.0.0.1:8080/panel' });
    expect(prepareBrowserUrl('localhost:3000')).toEqual({ ok: true, url: 'http://localhost:3000/' });
    expect(prepareBrowserUrl('192.168.1.20:5173/app')).toEqual({ ok: true, url: 'http://192.168.1.20:5173/app' });
  });

  it('prepareBrowserUrl rejects empty, spaced and dangerous input', () => {
    expect(prepareBrowserUrl('').ok).toBe(false);
    expect(prepareBrowserUrl('   ').ok).toBe(false);
    expect(prepareBrowserUrl('two words').ok).toBe(false);
    expect(prepareBrowserUrl('javascript:alert(1)').ok).toBe(false);
    expect(prepareBrowserUrl('file:///C:/Windows/win.ini').ok).toBe(false);
    expect(prepareBrowserUrl('data:text/html,<h1>x</h1>').ok).toBe(false);
    expect(prepareBrowserUrl('ftp://example.com/file').ok).toBe(false);
  });

  it('history keeps newest first, deduplicates and caps the list', () => {
    let history = pushBrowserVisit([], 'https://a.example/', 'A', 1000);
    history = pushBrowserVisit(history, 'https://b.example/', undefined, 2000);
    history = pushBrowserVisit(history, 'https://a.example/', 'A again', 3000);
    expect(history.map((h) => h.url)).toEqual(['https://a.example/', 'https://b.example/']);
    expect(history[0]).toMatchObject({ title: 'A again', host: 'a.example', visitedAt: 3000 });
    // updating a title for an old entry keeps it at the top and preserves the text
    history = pushBrowserVisit(history, 'https://a.example/', 'Новое имя', 3500);
    expect(history[0].title).toBe('Новое имя');
    // placeholder title is generated from the URL when none is given
    expect(pushBrowserVisit([], 'https://docs.example/guide')[0].title.length).toBeGreaterThan(0);
    // non-http URLs are ignored
    expect(pushBrowserVisit(history, 'javascript:alert(1)')).toBe(history);
    // cap
    let many: ReturnType<typeof pushBrowserVisit> = [];
    for (let i = 0; i < BROWSER_HISTORY_LIMIT + 25; i++) many = pushBrowserVisit(many, `https://site${i}.example/`, `S${i}`, i);
    expect(many).toHaveLength(BROWSER_HISTORY_LIMIT);
    expect(many[0].url).toBe(`https://site${BROWSER_HISTORY_LIMIT + 24}.example/`);
  });

  it('removeBrowserVisit deletes only the requested entry', () => {
    const history = pushBrowserVisit(pushBrowserVisit([], 'https://a.example/'), 'https://b.example/');
    expect(removeBrowserVisit(history, 'https://a.example/').map((h) => h.url)).toEqual(['https://b.example/']);
  });

  it('stack follows in-site navigation, back and forward', () => {
    let s = { stack: [] as string[], index: -1 };
    s = syncBrowserStack(s, 'https://a.example/');
    s = syncBrowserStack(s, 'https://a.example/next');
    s = syncBrowserStack(s, 'https://b.example/');
    expect(s).toEqual({ stack: ['https://a.example/', 'https://a.example/next', 'https://b.example/'], index: 2 });
    // browser back
    let back = stepBrowserStack(s, -1);
    expect(back?.url).toBe('https://a.example/next');
    s = syncBrowserStack(s, back!.url);
    expect(s.index).toBe(1);
    // browser back again
    s = syncBrowserStack(s, stepBrowserStack(s, -1)!.url);
    expect(s).toEqual({ stack: ['https://a.example/', 'https://a.example/next', 'https://b.example/'], index: 0 });
    expect(stepBrowserStack(s, -1)).toBeNull();
    // forward
    s = syncBrowserStack(s, stepBrowserStack(s, 1)!.url);
    expect(s.index).toBe(1);
    // new navigation truncates forward history
    s = syncBrowserStack(s, 'https://c.example/');
    expect(s).toEqual({ stack: ['https://a.example/', 'https://a.example/next', 'https://c.example/'], index: 2 });
    expect(stepBrowserStack(s, 1)).toBeNull();
    // same URL is a no-op
    expect(syncBrowserStack(s, 'https://c.example/')).toEqual(s);
  });

  it('sanitizeBrowserState restores a persisted session and rejects broken data', () => {
    expect(sanitizeBrowserState(null)).toEqual(createBrowserState());
    expect(sanitizeBrowserState({ open: 'yes', target: 'javascript:alert(1)', stack: 'x' })).toEqual(createBrowserState());
    const restored = sanitizeBrowserState({
      open: true,
      target: 'https://a.example/',
      navSeq: 4,
      url: 'https://b.example/',
      title: 'B',
      stack: ['https://a.example/', 'bad', 'https://b.example/', 'https://b.example/'],
      index: 9,
    });
    expect(restored).toMatchObject({ open: true, target: 'https://a.example/', navSeq: 4, url: 'https://b.example/', index: 1 });
    expect(restored.stack).toEqual(['https://a.example/', 'https://b.example/']);
    // a URL without an explicit stack still gets one
    const minimal = sanitizeBrowserState({ target: 'https://solo.example/' });
    expect(minimal).toMatchObject({ url: 'https://solo.example/', stack: ['https://solo.example/'], index: 0, open: false });
    // the start page can be "on top of" a stored stack, so Back still returns to the last page
    const atHome = sanitizeBrowserState({
      open: true,
      home: true,
      target: null,
      url: null,
      title: '',
      stack: ['https://a.example/', 'https://b.example/'],
      index: 1,
    });
    expect(atHome).toMatchObject({ open: true, home: true, target: null, url: null, index: 1, stack: ['https://a.example/', 'https://b.example/'] });
    // home is meaningless without a stored page to go Back to
    expect(sanitizeBrowserState({ home: true }).home).toBe(false);
    expect(sanitizeBrowserState({ home: true, stack: ['https://a.example/'], url: 'https://a.example/' }).home).toBe(false);
    expect(sanitizeBrowserState({ home: true, target: 'https://a.example/' }).home).toBe(false);
    // a never-landed load (?landed=false) survives a restart so the redirect replacement still works
    expect(sanitizeBrowserState({ target: 'https://a.example/', landed: false }).landed).toBe(false);
  });

  it('sanitizeBrowserHistory drops invalid entries and duplicates', () => {
    const list = sanitizeBrowserHistory([
      { url: 'https://a.example/', title: 'A', visitedAt: 5 },
      { url: 'javascript:alert(1)', title: 'bad', visitedAt: 6 },
      { url: 'https://a.example/', title: 'dup', visitedAt: 7 },
      null,
      { url: 'http://127.0.0.1:8080/x' },
    ]);
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({ url: 'https://a.example/', title: 'A', host: 'a.example', visitedAt: 5 });
    expect(list[1].host).toBe('127.0.0.1');
    expect(list[1].visitedAt).toBe(0);
    expect(sanitizeBrowserHistory('nope')).toEqual([]);
  });
});
