import { describe, expect, it } from 'vitest';
import { decodeHtmlEntities, parseBookmarksHtml } from './bookmarks';

const SAMPLE = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
    <DT><H3 PERSONAL_TOOLBAR_FOLDER="true">Bookmarks bar</H3>
    <DL><p>
        <DT><A HREF="https://example.com/article?a=1&amp;b=2" ADD_DATE="1700000000" TAGS="reading,Tools">Example &amp; Co &#8212; article</A>
        <DT><H3>Разработка</H3>
        <DL><p>
            <DT><A HREF="https://docs.example.org/guide" ADD_DATE="1710000000">JS &lt;Guide&gt;</A>
            <DT><A HREF="https://design.example.org/" ADD_DATE="1710000000000" TAGS="ui, reading">Дизайн-система</A>
        </DL><p>
        <DT><A HREF="javascript:alert(1)">Закладка-скрипт</A>
        <DT><A HREF="place:type=6&amp;sort=0">Умная закладка</A>
        <DT><A HREF="http://localhost:3000/notes">Локальные заметки</A>
    </DL><p>
    <DT><H3>Other bookmarks</H3>
    <DL><p>
        <DT><A HREF="https://www.are.na/channels">Are.na — каналы</A>
        <DT><A HREF="https://www.are.na/channels">Дубль</A>
    </DL><p>
</DL><p>
`;

describe('decodeHtmlEntities', () => {
  it('decodes named and numeric entities', () => {
    expect(decodeHtmlEntities('A &amp; B &lt;3 &#8212; &#x2713; &quot;ok&quot;')).toBe('A & B <3 — ✓ "ok"');
  });
});

describe('parseBookmarksHtml', () => {
  const result = parseBookmarksHtml(SAMPLE);

  it('extracts only http(s) bookmarks', () => {
    expect(result.total).toBe(8);
    expect(result.bookmarks.map((b) => b.url)).toEqual([
      'https://example.com/article?a=1&b=2',
      'https://docs.example.org/guide',
      'https://design.example.org/',
      'http://localhost:3000/notes',
      'https://www.are.na/channels',
      'https://www.are.na/channels',
    ]);
  });

  it('decodes titles and attributes', () => {
    const first = result.bookmarks[0];
    expect(first.title).toBe('Example & Co — article');
    expect(first.tags).toEqual(['reading', 'tools']);
    expect(first.addedAt).toBe(1700000000 * 1000);
    expect(result.bookmarks[1].title).toBe('JS <Guide>');
  });

  it('derives topic and folder tag from nested folders, ignoring generic roots', () => {
    const nested = result.bookmarks[1];
    expect(nested.folder).toBe('Разработка');
    expect(nested.topic).toBe('Разработка');
    expect(nested.tags).toContain('разработка');

    const toolbar = result.bookmarks[0];
    expect(toolbar.folder).toBe('');
    expect(toolbar.topic).toBe('Другое');

    const other = result.bookmarks[4];
    expect(other.folder).toBe('');
    expect(other.tags).toEqual([]);
  });

  it('accepts millisecond timestamps and ignores invalid dates', () => {
    expect(result.bookmarks[2].addedAt).toBe(1710000000000);
    const noDate = parseBookmarksHtml('<DL><DT><A HREF="https://example.com" ADD_DATE="0">X</A></DL>');
    expect(noDate.bookmarks[0].addedAt).toBeUndefined();
  });

  it('returns an empty result for files without bookmarks', () => {
    const empty = parseBookmarksHtml('<html><body>Ничего</body></html>');
    expect(empty.bookmarks).toEqual([]);
    expect(empty.total).toBe(0);
    expect(empty.truncated).toBe(false);
  });

  it('handles large exports and reports truncation', () => {
    const many = Array.from({ length: 5200 }, (_, i) => `<DT><A HREF="https://example.com/${i}">Page ${i}</A>`).join('\n');
    const parsed = parseBookmarksHtml(`<DL>${many}</DL>`);
    expect(parsed.bookmarks.length).toBe(5000);
    expect(parsed.total).toBe(5200);
    expect(parsed.truncated).toBe(true);
  });
});
