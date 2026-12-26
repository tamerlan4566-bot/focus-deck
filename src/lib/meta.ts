import type { Cadence, LinkStatus, SoundId, TimerMode, Topic, WatchStatus } from '../types';

export const TOPICS: Topic[] = [
  'Продукт',
  'Дизайн',
  'Разработка',
  'Чтение',
  'Медиа',
  'Идеи',
  'Архив',
  'Личное',
  'Другое',
];

export const LINK_STATUS_META: Record<LinkStatus, { label: string; hint: string }> = {
  queued: { label: 'В очереди', hint: 'Ждёт своего момента' },
  active: { label: 'В работе', hint: 'Сейчас в поле внимания' },
  paused: { label: 'Отложено', hint: 'Вернуться позже' },
  done: { label: 'Изучено', hint: 'Разобрано и усвоено' },
};

export const LINK_STATUS_ORDER: LinkStatus[] = ['queued', 'active', 'paused', 'done'];

export const SOUND_META: Record<SoundId, { label: string; hint: string }> = {
  silence: { label: 'Тишина', hint: 'Чистый фокус без шума' },
  rain: { label: 'Дождь', hint: 'Мягкий ливень за окном' },
  pink: { label: 'Розовый шум', hint: 'Ровный тёплый спектр' },
  fire: { label: 'Костёр', hint: 'Тихое потрескивание огня' },
  wind: { label: 'Ветер', hint: 'Мягкий ветер в листве' },
  ocean: { label: 'Океан', hint: 'Спокойные волны у берега' },
};

export const TIMER_META: Record<TimerMode, { label: string; short: string }> = {
  focus: { label: 'Фокус', short: 'ФОКУС' },
  break: { label: 'Перерыв', short: 'ПЕРЕРЫВ' },
  longBreak: { label: 'Длинный отдых', short: 'ОТДЫХ' },
};

export const CADENCE_META: Record<Cadence, { label: string; ms: number }> = {
  hourly: { label: 'Каждый час', ms: 60 * 60 * 1000 },
  daily: { label: 'Раз в день', ms: 24 * 60 * 60 * 1000 },
  weekly: { label: 'Раз в неделю', ms: 7 * 24 * 60 * 60 * 1000 },
};

export const WATCH_STATUS_META: Record<WatchStatus, { label: string }> = {
  planned: { label: 'В планах' },
  watching: { label: 'Наблюдаю' },
  paused: { label: 'Пауза' },
};

export const CHART_COLORS = [
  '#3ddc97',
  '#f7a34b',
  '#59c3c3',
  '#ff8a70',
  '#a6d96a',
  '#d7c4ff',
  '#f2d27a',
  '#7fb3ff',
  '#8d9b95',
];

export function topicColor(topic: string): string {
  const idx = TOPICS.indexOf(topic as Topic);
  if (idx >= 0) return CHART_COLORS[idx % CHART_COLORS.length];
  let hash = 0;
  for (let i = 0; i < topic.length; i++) hash = (hash * 31 + topic.charCodeAt(i)) | 0;
  return CHART_COLORS[Math.abs(hash) % CHART_COLORS.length];
}

export function domainColor(domain: string): { from: string; to: string; solid: string } {
  const palette: Array<[string, string, string]> = [
    ['#1f8a68', '#0d3d32', '#3ddc97'],
    ['#b86b2a', '#4b2b12', '#f7a34b'],
    ['#2e7d84', '#12383b', '#59c3c3'],
    ['#a8544a', '#42201d', '#ff8a70'],
    ['#5f7f3a', '#283619', '#a6d96a'],
    ['#6d5fa8', '#2b2548', '#b7a6ff'],
    ['#9a7b34', '#3d3014', '#f2d27a'],
    ['#456b9e', '#1c2c42', '#7fb3ff'],
  ];
  let hash = 0;
  for (let i = 0; i < domain.length; i++) hash = (hash * 33 + domain.charCodeAt(i)) | 0;
  const [from, to, solid] = palette[Math.abs(hash) % palette.length];
  return { from, to, solid };
}

export const PROXY_URLS = [
  (url: string) => `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`,
  (url: string) => `https://corsproxy.io/?url=${encodeURIComponent(url)}`,
];
