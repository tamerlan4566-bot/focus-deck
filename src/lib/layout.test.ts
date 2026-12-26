import { describe, expect, it } from 'vitest';
import {
  OVERVIEW_CARD_IDS,
  OVERVIEW_CARD_META,
  OVERVIEW_COLS,
  defaultOverviewLayout,
  isDefaultOverviewLayout,
  moveOverviewCard,
  resizeOverviewCard,
  sanitizeOverviewLayout,
  shiftOverviewCard,
} from './layout';

describe('overview layout', () => {
  it('default layout contains every card once and spans 12 columns per row', () => {
    const layout = defaultOverviewLayout();
    expect(layout.order).toEqual(OVERVIEW_CARD_IDS);
    // The first three cards fill a 12-column row each across the two rows taken by the timer.
    const firstRow =
      (layout.cards.timer?.cols || 0) + (layout.cards.clock?.cols || 0);
    const secondRow =
      (layout.cards.timer?.cols || 0) + (layout.cards.sound?.cols || 0);
    expect(firstRow).toBe(OVERVIEW_COLS);
    expect(secondRow).toBe(OVERVIEW_COLS);
    expect(layout.cards.timer).toMatchObject({ cols: 7, rows: 2 });
    expect(layout.cards.external).toMatchObject({ cols: 12, rows: 1 });
    expect(isDefaultOverviewLayout(layout)).toBe(true);
  });

  it('sanitize repairs missing, duplicated and out-of-range values', () => {
    const dirty = {
      order: ['plan', 'unknown', 'plan', 'clock'],
      cards: {
        plan: { cols: 99, minH: 99999 },
        clock: { cols: 1, minH: 20 },
        timer: { cols: 'x' },
        sound: null,
      },
    };
    const layout = sanitizeOverviewLayout(dirty);
    expect(layout.order.slice(0, 3)).toEqual(['plan', 'clock', 'timer']);
    expect(new Set(layout.order).size).toBe(OVERVIEW_CARD_IDS.length);
    expect(layout.order).toHaveLength(OVERVIEW_CARD_IDS.length);
    expect(layout.cards.plan?.cols).toBe(12);
    expect(layout.cards.plan?.minH).toBe(1400);
    expect(layout.cards.clock?.cols).toBe(OVERVIEW_CARD_META.clock.minCols);
    expect(layout.cards.clock?.minH).toBeUndefined();
    expect(layout.cards.timer?.cols).toBe(7);
    expect(layout.cards.sound?.cols).toBe(OVERVIEW_CARD_META.sound.defaultCols);
    expect(isDefaultOverviewLayout(layout)).toBe(false);
  });

  it('sanitize falls back to defaults for garbage input', () => {
    expect(sanitizeOverviewLayout(null)).toEqual(defaultOverviewLayout());
    expect(sanitizeOverviewLayout('nope')).toEqual(defaultOverviewLayout());
    expect(sanitizeOverviewLayout({ order: 'x', cards: 42 })).toEqual(defaultOverviewLayout());
  });

  it('resize clamps width to the card minimum and 12 columns, height to the floor', () => {
    const layout = defaultOverviewLayout();
    const narrow = resizeOverviewCard(layout, 'timer', { cols: 1 });
    expect(narrow.cards.timer?.cols).toBe(OVERVIEW_CARD_META.timer.minCols);
    expect(narrow.cards.timer?.rows).toBe(2);
    const wide = resizeOverviewCard(layout, 'clock', { cols: 20 });
    expect(wide.cards.clock?.cols).toBe(12);
    const tall = resizeOverviewCard(layout, 'plan', { cols: 8, minH: 520 });
    expect(tall.cards.plan).toMatchObject({ cols: 8, minH: 520 });
    // height below the floor clears the explicit minimum
    expect(resizeOverviewCard(tall, 'plan', { minH: 40 }).cards.plan?.minH).toBeUndefined();
    // other cards stay untouched
    expect(tall.cards.stats).toEqual(layout.cards.stats);
    expect(layout.cards.plan?.cols).toBe(7);
  });

  it('minH is a floor on the 8px grid: sanitize snaps odd values, 0/absent means auto', () => {
    const layout = sanitizeOverviewLayout({
      cards: { plan: { cols: 7, minH: 523 }, stats: { cols: 5, minH: 164 }, timer: { cols: 7, minH: 0 } },
    });
    expect(layout.cards.plan?.minH).toBe(520);
    // 164 rounds to 160; 167 would round to 168
    expect(layout.cards.stats?.minH).toBe(160);
    expect(layout.cards.timer?.minH).toBeUndefined();
    // 520 is kept as a floor: shrinking the width never drops the floor, height follows max(floor, content)
    const resized = resizeOverviewCard(defaultOverviewLayout(), 'plan', { minH: 520 });
    expect(resized.cards.plan?.minH).toBe(520);
    expect(resizeOverviewCard(resized, 'plan', { cols: 9 }).cards.plan).toMatchObject({ cols: 9, minH: 520 });
    // Passing a value under the floor clears the floor back to auto
    expect(resizeOverviewCard(resized, 'plan', { minH: 0 }).cards.plan?.minH).toBeUndefined();
    expect(resizeOverviewCard(resized, 'plan', { minH: 159 }).cards.plan?.minH).toBeUndefined();
    expect(resizeOverviewCard(resized, 'plan', { minH: 160 }).cards.plan?.minH).toBe(160);
    expect(resizeOverviewCard(resized, 'plan', { minH: 5000 }).cards.plan?.minH).toBe(1400);
  });

  it('move places the dragged card into the target slot in both directions', () => {
    const layout = defaultOverviewLayout();
    const forward = moveOverviewCard(layout, 'timer', 'plan');
    expect(forward.order.slice(0, 5)).toEqual(['clock', 'sound', 'plan', 'timer', 'stats']);
    const backward = moveOverviewCard(layout, 'external', 'clock');
    expect(backward.order.slice(0, 5)).toEqual(['timer', 'external', 'clock', 'sound', 'plan']);
    const toEnd = moveOverviewCard(layout, 'timer', null);
    expect(toEnd.order[toEnd.order.length - 1]).toBe('timer');
    expect(toEnd.order).toHaveLength(OVERVIEW_CARD_IDS.length);
    expect(moveOverviewCard(layout, 'timer', 'timer')).toBe(layout);
  });

  it('shift swaps neighbours and stops at the edges', () => {
    const layout = defaultOverviewLayout();
    expect(shiftOverviewCard(layout, 'clock', -1).order.slice(0, 2)).toEqual(['clock', 'timer']);
    expect(shiftOverviewCard(layout, 'timer', -1)).toBe(layout);
    expect(shiftOverviewCard(layout, 'recent-finds', 1)).toBe(layout);
    const last = layout.order[layout.order.length - 1];
    const shifted = shiftOverviewCard(layout, last, -1);
    expect(shifted.order[shifted.order.length - 1]).toBe(layout.order[layout.order.length - 2]);
  });
});
