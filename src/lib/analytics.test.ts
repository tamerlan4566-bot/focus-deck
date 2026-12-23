import { describe, expect, it } from 'vitest';
import { byDomain, byTopic, dailySeries, linkTitleForSession, periodStats, sessionsInRange, startOfRange, todayStats, topLinks } from './analytics';
import { createBlankDoc } from './seed';
import type { LinkItem, SessionItem, WorkspaceDoc } from '../types';

function session(id: string, fields: Partial<SessionItem> & { endedAt: number; minutes: number }): SessionItem {
  return {
    id,
    startedAt: fields.endedAt - fields.minutes * 60_000,
    label: '',
    domain: '',
    topic: '',
    ...fields,
    _m: {},
  };
}

const localTime = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min, 0, 0).getTime();

describe('analytics aggregation', () => {
  const now = localTime(2026, 12, 23, 18);
  const sessions: SessionItem[] = [
    session('s1', { endedAt: localTime(2026, 12, 23, 10), minutes: 25, domain: 'linear.app', topic: 'Продукт', linkId: 'l1', linkTitle: 'Linear' }),
    session('s2', { endedAt: localTime(2026, 12, 23, 11), minutes: 25, domain: 'linear.app', topic: 'Продукт', linkId: 'l1', linkTitle: 'Linear' }),
    session('s3', { endedAt: localTime(2026, 12, 22, 15), minutes: 25, domain: 'cosmos.so', topic: 'Дизайн', linkId: 'l2' }),
    session('s4', { endedAt: localTime(2026, 12, 20, 9), minutes: 25, domain: '', topic: '', label: 'Свободный фокус' }),
    session('s5', { endedAt: localTime(2026, 10, 1, 9), minutes: 25, domain: 'old.example', topic: 'Архив' }),
  ];

  it('aggregates by domain, sorted by minutes with shares', () => {
    const slices = byDomain(sessions);
    expect(slices[0]).toMatchObject({ key: 'linear.app', label: 'linear.app', minutes: 50, sessions: 2 });
    expect(slices[0].share).toBeCloseTo(0.4);
    expect(slices.find((s) => s.key === '__none__')?.label).toBe('Без привязки к ссылке');
    expect(slices.find((s) => s.key === 'cosmos.so')).toMatchObject({ minutes: 25, sessions: 1 });
    const total = slices.reduce((sum, s) => sum + s.share, 0);
    expect(total).toBeCloseTo(1);
    expect(slices.map((s) => s.minutes)).toEqual([...slices.map((s) => s.minutes)].sort((a, b) => b - a));
  });

  it('aggregates by topic and groups empty topics under "Другое"', () => {
    const slices = byTopic(sessions);
    expect(slices[0]).toMatchObject({ key: 'Продукт', minutes: 50, sessions: 2 });
    expect(slices.find((s) => s.key === 'Дизайн')?.minutes).toBe(25);
    expect(slices.find((s) => s.key === 'Другое')?.minutes).toBe(25);
  });

  it('builds a daily series with zero-filled days and a flagged today', () => {
    const series = dailySeries(sessions, 7, now);
    expect(series).toHaveLength(7);
    expect(series[6].isToday).toBe(true);
    expect(series.slice(0, 6).every((d) => !d.isToday)).toBe(true);
    expect(series[6].minutes).toBe(50);
    expect(series[5].minutes).toBe(25);
    expect(series[4].minutes).toBe(0);
    expect(series[3].minutes).toBe(25);
    expect(series[0].minutes).toBe(0);
  });

  it('spans month boundaries correctly for 30 days', () => {
    const series = dailySeries(sessions, 30, localTime(2026, 1, 3, 12));
    expect(series).toHaveLength(30);
    expect(series[29].isToday).toBe(true);
    expect(series[0].key).toBe('2025-12-05');
  });

  it('filters sessions within an inclusive range', () => {
    const from = startOfRange(7, now);
    const inWeek = sessionsInRange(sessions, from, now);
    expect(inWeek.map((s) => s.id).sort()).toEqual(['s1', 's2', 's3', 's4']);
    expect(sessionsInRange(sessions, from, localTime(2026, 12, 22, 23)).map((s) => s.id)).toEqual(['s3', 's4']);
    expect(sessionsInRange(sessions, from, localTime(2026, 12, 23, 10)).map((s) => s.id)).toEqual(['s1', 's3', 's4']);
  });

  it('ranks top links and merges sessions of the same link', () => {
    const top = topLinks(sessions, 3);
    expect(top).toHaveLength(3);
    expect(top[0]).toMatchObject({ key: 'l1', label: 'Linear', minutes: 50, sessions: 2, domain: 'linear.app' });
    expect(top[1]).toMatchObject({ key: 'l2', minutes: 25, sessions: 1 });
    expect(top[2]).toMatchObject({ label: 'Свободный фокус', minutes: 25 });
  });

  it('computes period stats', () => {
    const stats = periodStats(sessionsInRange(sessions, startOfRange(30, now), now));
    expect(stats.sessions).toBe(4);
    expect(stats.minutes).toBe(100);
    expect(stats.avgMinutes).toBe(25);
    expect(stats.activeDays).toBe(3);
    expect(stats.domains).toBe(2);
    expect(periodStats([])).toEqual({ sessions: 0, minutes: 0, avgMinutes: 0, activeDays: 0, domains: 0 });
  });

  it('computes today stats from a workspace document and ignores deleted links', () => {
    const doc = createBlankDoc();
    doc.sessions.s1 = sessions[0];
    doc.sessions.s3 = sessions[2];
    doc.sessions.s5 = sessions[4];
    const live: LinkItem = { id: 'l1', url: 'https://linear.app', title: 'Linear', domain: 'linear.app', status: 'active', tags: [], notes: '', progress: 10, topic: 'Продукт', createdAt: 1, updatedAt: 1, _m: {} };
    doc.links.l1 = live;
    doc.links.l2 = { ...live, id: 'l2', status: 'queued', _m: {} };
    doc.links.l3 = { ...live, id: 'l3', status: 'paused', _m: {} };
    doc.links.l4 = { ...live, id: 'l4', status: 'done', _m: {} };
    doc.links.l5 = { id: 'l5', _m: {}, _x: '1:0:x' } as LinkItem;
    expect(todayStats(doc, now)).toEqual({ sessions: 1, minutes: 25, openLinks: 2 });
  });

  it('resolves a session title from live links with fallbacks', () => {
    const doc: WorkspaceDoc = createBlankDoc();
    doc.links.l1 = { id: 'l1', url: 'https://linear.app', title: 'Live title', domain: 'linear.app', status: 'active', tags: [], notes: '', progress: 0, topic: 'Продукт', createdAt: 1, updatedAt: 1, _m: {} };
    doc.links.dead = { id: 'dead', _m: {}, _x: '1:0:x' } as LinkItem;
    expect(linkTitleForSession(session('a', { endedAt: 1, minutes: 1, linkId: 'l1' }), doc)).toBe('Live title');
    expect(linkTitleForSession(session('b', { endedAt: 1, minutes: 1, linkId: 'dead', linkTitle: 'Saved title' }), doc)).toBe('Saved title');
    expect(linkTitleForSession(session('c', { endedAt: 1, minutes: 1, label: 'Free' }), doc)).toBe('Free');
    expect(linkTitleForSession(session('d', { endedAt: 1, minutes: 1 }), doc)).toBe('Фокус-сессия');
  });
});
