import type { LinkItem, SessionItem, WorkspaceDoc } from '../types';
import { isAlive } from '../types';
import { dayKey, startOfDay } from './time';

export interface Slice {
  key: string;
  label: string;
  minutes: number;
  sessions: number;
  share: number;
}

export interface DayPoint {
  key: string;
  ts: number;
  minutes: number;
  sessions: number;
  isToday: boolean;
}

export function liveSessions(doc: WorkspaceDoc): SessionItem[] {
  return Object.values(doc.sessions).filter(isAlive);
}

export function liveLinks(doc: WorkspaceDoc): LinkItem[] {
  return Object.values(doc.links).filter(isAlive);
}

export function startOfRange(days: number, now = Date.now()): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - (days - 1));
  return d.getTime();
}

export function sessionsInRange(sessions: SessionItem[], from: number, to: number): SessionItem[] {
  return sessions.filter((s) => s.endedAt >= from && s.endedAt <= to);
}

function aggregate(sessions: SessionItem[], pick: (s: SessionItem) => { key: string; label: string }): Slice[] {
  const map = new Map<string, { label: string; minutes: number; sessions: number }>();
  let total = 0;
  for (const s of sessions) {
    const { key, label } = pick(s);
    const prev = map.get(key) || { label, minutes: 0, sessions: 0 };
    prev.minutes += s.minutes;
    prev.sessions += 1;
    map.set(key, prev);
    total += s.minutes;
  }
  return Array.from(map.entries())
    .map(([key, value]) => ({
      key,
      label: value.label,
      minutes: value.minutes,
      sessions: value.sessions,
      share: total > 0 ? value.minutes / total : 0,
    }))
    .sort((a, b) => b.minutes - a.minutes || a.label.localeCompare(b.label, 'ru'));
}

export function byDomain(sessions: SessionItem[]): Slice[] {
  return aggregate(sessions, (s) => ({
    key: s.domain || '__none__',
    label: s.domain || 'Без привязки к ссылке',
  }));
}

export function byTopic(sessions: SessionItem[]): Slice[] {
  return aggregate(sessions, (s) => ({
    key: s.topic || 'Другое',
    label: s.topic || 'Другое',
  }));
}

export function dailySeries(sessions: SessionItem[], days: number, now = Date.now()): DayPoint[] {
  const today = startOfDay(now);
  const map = new Map<string, { minutes: number; sessions: number }>();
  for (const s of sessions) {
    const key = dayKey(s.endedAt);
    const prev = map.get(key) || { minutes: 0, sessions: 0 };
    prev.minutes += s.minutes;
    prev.sessions += 1;
    map.set(key, prev);
  }
  const out: DayPoint[] = [];
  const todayKey = dayKey(today);
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    const key = dayKey(d.getTime());
    const v = map.get(key);
    out.push({
      key,
      ts: d.getTime(),
      minutes: v?.minutes || 0,
      sessions: v?.sessions || 0,
      isToday: key === todayKey,
    });
  }
  return out;
}

export function topLinks(sessions: SessionItem[], limit = 5): Array<{ key: string; label: string; minutes: number; sessions: number; domain: string; share: number }> {
  const map = new Map<string, { label: string; domain: string; minutes: number; sessions: number }>();
  let total = 0;
  for (const s of sessions) {
    const key = s.linkId || s.label || 'free';
    const prev = map.get(key) || {
      label: s.linkId ? s.linkTitle || s.label : s.label || 'Свободный фокус',
      domain: s.domain || '',
      minutes: 0,
      sessions: 0,
    };
    prev.minutes += s.minutes;
    prev.sessions += 1;
    map.set(key, prev);
    total += s.minutes;
  }
  return Array.from(map.entries())
    .map(([key, v]) => ({ key, ...v, share: total > 0 ? v.minutes / total : 0 }))
    .sort((a, b) => b.minutes - a.minutes)
    .slice(0, limit);
}

export interface PeriodStats {
  sessions: number;
  minutes: number;
  avgMinutes: number;
  activeDays: number;
  domains: number;
}

export function periodStats(sessions: SessionItem[]): PeriodStats {
  const minutes = sessions.reduce((sum, s) => sum + s.minutes, 0);
  const dayKeys = new Set(sessions.map((s) => dayKey(s.endedAt)));
  const domains = new Set(sessions.map((s) => s.domain).filter(Boolean));
  return {
    sessions: sessions.length,
    minutes,
    avgMinutes: sessions.length ? Math.round(minutes / sessions.length) : 0,
    activeDays: dayKeys.size,
    domains: domains.size,
  };
}

export function todayStats(doc: WorkspaceDoc, now = Date.now()): { sessions: number; minutes: number; openLinks: number } {
  const from = startOfDay(now);
  const today = sessionsInRange(liveSessions(doc), from, now + 1000);
  const openLinks = liveLinks(doc).filter((l) => l.status === 'active' || l.status === 'queued').length;
  return {
    sessions: today.length,
    minutes: today.reduce((sum, s) => sum + s.minutes, 0),
    openLinks,
  };
}

export function linkTitleForSession(s: SessionItem, doc: WorkspaceDoc): string {
  if (s.linkId && doc.links[s.linkId] && !doc.links[s.linkId]._x) return doc.links[s.linkId].title;
  if (s.linkId && s.linkTitle) return s.linkTitle;
  return s.label || 'Фокус-сессия';
}
