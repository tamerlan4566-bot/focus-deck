import type { OverviewCardId, OverviewCardLayout, OverviewLayout } from '../types';

export const OVERVIEW_COLS = 12;

export interface OverviewCardMeta {
  id: OverviewCardId;
  title: string;
  defaultCols: number;
  minCols: number;
  defaultRows: number;
}

/** Card metadata in the default visual order. */
export const OVERVIEW_CARD_META: Record<OverviewCardId, OverviewCardMeta> = {
  timer: { id: 'timer', title: 'Таймер', defaultCols: 7, minCols: 5, defaultRows: 2 },
  clock: { id: 'clock', title: 'Часы', defaultCols: 5, minCols: 3, defaultRows: 1 },
  sound: { id: 'sound', title: 'Атмосфера', defaultCols: 5, minCols: 4, defaultRows: 1 },
  plan: { id: 'plan', title: 'План фокуса', defaultCols: 7, minCols: 5, defaultRows: 1 },
  stats: { id: 'stats', title: 'Статистика', defaultCols: 5, minCols: 4, defaultRows: 1 },
  external: { id: 'external', title: 'Встроенные окна', defaultCols: 12, minCols: 6, defaultRows: 1 },
  'recent-links': { id: 'recent-links', title: 'Последние ссылки', defaultCols: 7, minCols: 5, defaultRows: 1 },
  'recent-finds': { id: 'recent-finds', title: 'Свежие находки', defaultCols: 5, minCols: 4, defaultRows: 1 },
};

export const OVERVIEW_CARD_IDS = Object.keys(OVERVIEW_CARD_META) as OverviewCardId[];

export const MIN_CARD_HEIGHT = 160;
export const MAX_CARD_HEIGHT = 1400;

function isCardId(value: unknown): value is OverviewCardId {
  return typeof value === 'string' && (OVERVIEW_CARD_IDS as string[]).includes(value);
}

function defaultCard(id: OverviewCardId): OverviewCardLayout {
  const meta = OVERVIEW_CARD_META[id];
  return { cols: meta.defaultCols, rows: meta.defaultRows };
}

export function defaultOverviewLayout(): OverviewLayout {
  const cards: Partial<Record<OverviewCardId, OverviewCardLayout>> = {};
  for (const id of OVERVIEW_CARD_IDS) cards[id] = defaultCard(id);
  return { order: [...OVERVIEW_CARD_IDS], cards };
}

/** Clamps a single card layout to sane values. */
export function clampCardLayout(id: OverviewCardId, raw: Partial<OverviewCardLayout> | undefined): OverviewCardLayout {
  const meta = OVERVIEW_CARD_META[id];
  const cols = Number.isFinite(raw?.cols) ? Math.round(raw!.cols as number) : meta.defaultCols;
  const minH = Number.isFinite(raw?.minH) ? Math.round(raw!.minH as number) : 0;
  const out: OverviewCardLayout = {
    cols: Math.min(OVERVIEW_COLS, Math.max(meta.minCols, cols)),
    rows: meta.defaultRows,
  };
  // Only an explicit height above the floor is stored (normalised to the 8px step);
  // 0 means "auto by content". A minH is a floor, never an exact height: the card still
  // grows when its content is taller at the current width.
  if (minH >= MIN_CARD_HEIGHT) {
    // Break exact 4px ties downward so 164px stays at 160px; values above
    // the midpoint (for example 167px) snap up to the next 8px step.
    const snapped = Math.ceil(minH / 8 - 0.5) * 8;
    out.minH = Math.min(MAX_CARD_HEIGHT, Math.max(MIN_CARD_HEIGHT, snapped));
  }
  return out;
}

/**
 * Accepts anything that came from local storage (possibly from an older or a broken build)
 * and returns a complete, duplicate-free layout. Missing cards are appended in default order.
 */
export function sanitizeOverviewLayout(raw: unknown): OverviewLayout {
  const fallback = defaultOverviewLayout();
  if (!raw || typeof raw !== 'object') return fallback;
  const source = raw as { order?: unknown; cards?: unknown };
  const order: OverviewCardId[] = [];
  if (Array.isArray(source.order)) {
    for (const id of source.order) {
      if (isCardId(id) && !order.includes(id)) order.push(id);
    }
  }
  for (const id of OVERVIEW_CARD_IDS) {
    if (!order.includes(id)) order.push(id);
  }
  const rawCards = source.cards && typeof source.cards === 'object' ? (source.cards as Record<string, Partial<OverviewCardLayout>>) : {};
  const cards: Partial<Record<OverviewCardId, OverviewCardLayout>> = {};
  for (const id of OVERVIEW_CARD_IDS) cards[id] = clampCardLayout(id, rawCards[id]);
  return { order, cards };
}

export function isDefaultOverviewLayout(layout: OverviewLayout): boolean {
  const def = defaultOverviewLayout();
  if (layout.order.join('|') !== def.order.join('|')) return false;
  return OVERVIEW_CARD_IDS.every((id) => {
    const a = layout.cards[id];
    const b = def.cards[id];
    return !!a && !!b && a.cols === b.cols && (a.rows || 1) === (b.rows || 1) && (a.minH || 0) === (b.minH || 0);
  });
}

/** Changes width and/or minimum height of one card. */
export function resizeOverviewCard(layout: OverviewLayout, id: OverviewCardId, patch: { cols?: number; minH?: number }): OverviewLayout {
  const current = layout.cards[id] || defaultCard(id);
  const next = clampCardLayout(id, {
    cols: patch.cols !== undefined ? patch.cols : current.cols,
    // Passing minH below the floor clears it (back to auto height).
    minH: patch.minH !== undefined ? patch.minH : current.minH,
  });
  return { ...layout, cards: { ...layout.cards, [id]: next } };
}

export function resetOverviewCard(layout: OverviewLayout, id: OverviewCardId): OverviewLayout {
  return { ...layout, cards: { ...layout.cards, [id]: defaultCard(id) } };
}

/**
 * Moves a card to the slot of `targetId` (the target itself shifts by one).
 * When `targetId` is null the card goes to the end.
 */
export function moveOverviewCard(layout: OverviewLayout, id: OverviewCardId, targetId: OverviewCardId | null): OverviewLayout {
  if (id === targetId) return layout;
  const current = sanitizeOrder(layout.order);
  const from = current.indexOf(id);
  if (from < 0) return layout;
  if (targetId === null) {
    const rest = current.filter((c) => c !== id);
    return { ...layout, order: [...rest, id] };
  }
  const target = current.indexOf(targetId);
  if (target < 0) return layout;
  const rest = current.filter((c) => c !== id);
  const insertAt = rest.indexOf(targetId) + (from < target ? 1 : 0);
  rest.splice(Math.max(0, Math.min(rest.length, insertAt)), 0, id);
  return { ...layout, order: rest };
}

/** Moves a card one position earlier (-1) or later (+1) in the visual order. */
export function shiftOverviewCard(layout: OverviewLayout, id: OverviewCardId, delta: -1 | 1): OverviewLayout {
  const order = sanitizeOrder(layout.order);
  const index = order.indexOf(id);
  const next = index + delta;
  if (index < 0 || next < 0 || next >= order.length) return layout;
  const copy = [...order];
  [copy[index], copy[next]] = [copy[next], copy[index]];
  return { ...layout, order: copy };
}

function sanitizeOrder(order: OverviewCardId[]): OverviewCardId[] {
  const out: OverviewCardId[] = [];
  for (const id of order) if (isCardId(id) && !out.includes(id)) out.push(id);
  for (const id of OVERVIEW_CARD_IDS) if (!out.includes(id)) out.push(id);
  return out;
}
