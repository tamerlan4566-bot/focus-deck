import { QuickActions } from '../components/QuickActions';
import { Localized } from '../state/language';
import { useCallback, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { ArrowRight, ArrowUpRight, GripHorizontal, Lock, LockOpen, Plus, Quote, RotateCcw, Sparkles } from 'lucide-react';
import { deckStore, useDeck } from '../state/store';
import { useUi } from '../state/ui';
import { isAlive, type OverviewCardId, type OverviewCardLayout } from '../types';
import { LINK_STATUS_META } from '../lib/meta';
import {
  MAX_CARD_HEIGHT,
  MIN_CARD_HEIGHT,
  OVERVIEW_CARD_META,
  OVERVIEW_COLS,
  isDefaultOverviewLayout,
} from '../lib/layout';
import { TimerCard } from '../components/TimerCard';
import { ClockCard } from '../components/ClockCard';
import { SoundCard } from '../components/SoundCard';
import { FocusPlanCard } from '../components/FocusPlanCard';
import { ExternalAppCard } from '../components/ExternalAppCard';
import { StatsCard } from '../components/StatsCard';
import { Monogram, ProgressBar, Switch, Tags, cn } from '../components/ui';
import { timeAgo } from '../lib/time';

function RecentLinks() {
  const snap = useDeck();
  const ui = useUi();
  const links = Object.values(snap.doc.links)
    .filter(isAlive)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 4);

  return (
    <section className="card recent-card" aria-label="Последние ссылки">
      <div className="card-head">
        <div>
          <div className="eyebrow"><Localized text={"Трекер ссылок"} /></div>
          <h2 className="card-title"><Localized text={"В работе и очереди"} /></h2>
        </div>
        <button type="button" className="text-link" onClick={() => ui.navigate('links')}>
          <Localized text={"Все ссылки"} /> <ArrowRight size={14} />
        </button>
      </div>
      <div className="recent-links">
        {links.map((link) => (
          <button key={link.id} type="button" className="recent-link" onClick={() => ui.navigate('links')}>
            <Monogram domain={link.domain} size="sm" />
            <span className="recent-link-main">
              <span className="recent-link-title">{link.title}</span>
              <span className="recent-link-sub">{link.domain} · {timeAgo(link.updatedAt, snap.now)}</span>
            </span>
            <span className="recent-link-progress">
              <ProgressBar value={link.progress} tone={link.status === 'done' ? 'amber' : 'emerald'} height={4} />
              <span>{link.progress}%</span>
            </span>
            <span className={cn('status-chip', `status-${link.status}`)}>{LINK_STATUS_META[link.status].label}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

function RecentFinds() {
  const snap = useDeck();
  const ui = useUi();
  const finds = Object.values(snap.doc.finds)
    .filter(isAlive)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 2);

  return (
    <section className="card recent-card finds-preview" aria-label="Свежие находки">
      <div className="card-head">
        <div>
          <div className="eyebrow"><Localized text={"Архив находок"} /></div>
          <h2 className="card-title"><Localized text={"Свежие заметки"} /></h2>
        </div>
        <button type="button" className="text-link" onClick={() => ui.navigate('finds')}>
          <Localized text={"Открыть архив"} /> <ArrowRight size={14} />
        </button>
      </div>
      <div className="finds-preview-list">
        {finds.map((find) => (
          <button key={find.id} type="button" className="find-preview" onClick={() => ui.navigate('finds')}>
            <span className="find-quote"><Quote size={15} /></span>
            <span className="find-preview-body">
              <span className="find-preview-comment">{find.comment}</span>
              <span className="find-preview-foot">
                <Monogram domain={find.domain} size="sm" />
                <strong>{find.title}</strong>
                <span>{find.domain}</span>
                <Tags tags={find.tags} limit={1} />
              </span>
            </span>
            <ArrowUpRight size={15} className="find-preview-arrow" />
          </button>
        ))}
      </div>
    </section>
  );
}

const CARD_BODIES: Record<OverviewCardId, () => ReactNode> = {
  timer: () => <TimerCard />,
  clock: () => <ClockCard />,
  sound: () => <SoundCard />,
  plan: () => <FocusPlanCard />,
  stats: () => <StatsCard />,
  external: () => <ExternalAppCard />,
  'recent-links': () => <RecentLinks />,
  'recent-finds': () => <RecentFinds />,
};

type ResizeAxis = 'x' | 'y' | 'xy';

interface DragState {
  id: OverviewCardId;
  over: OverviewCardId;
  x: number;
  y: number;
}

const RESIZE_HANDLES: Array<{ axis: ResizeAxis; className: string; label: string; title: string }> = [
  { axis: 'x', className: 'card-resize-x', label: 'Изменить ширину карточки', title: 'Потяните, чтобы изменить ширину · двойной клик — сбросить' },
  { axis: 'y', className: 'card-resize-y', label: 'Изменить высоту карточки', title: 'Потяните, чтобы изменить высоту · двойной клик — сбросить' },
  { axis: 'xy', className: 'card-resize-xy', label: 'Изменить размер карточки', title: 'Потяните, чтобы изменить ширину и высоту · двойной клик — сбросить' },
];

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Height the card would have with no explicit minH in the current layout (its own content,
 * stretched to the tallest card in the grid row). Used as the threshold for the height floor:
 * a drag that ends at or below this height simply clears minH back to "auto", so we never store
 * a meaningless floor under the content and the card never snaps when the layout changes later.
 */
function measureAutoHeight(card: HTMLElement | null): number {
  if (!card) return 0;
  const previous = card.style.minHeight;
  card.style.minHeight = '';
  const height = card.getBoundingClientRect().height;
  card.style.minHeight = previous;
  return height;
}

export function OverviewPage({ onMini }: { onMini: () => void }) {
  const snap = useDeck();
  const quiet = snap.doc.settings.quiet;
  const locked = snap.editLocked;
  const layout = snap.overviewLayout;
  const gridRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const [resizing, setResizing] = useState<{ id: OverviewCardId; axis: ResizeAxis } | null>(null);
  const customLayout = !isDefaultOverviewLayout(layout);

  const setDragState = useCallback((next: DragState | null) => {
    dragRef.current = next;
    setDrag(next);
  }, []);

  /** Pointer-based reorder: works with mouse, touch and pen; cards stay in place, only order changes. */
  const startDrag = useCallback(
    (id: OverviewCardId) => (event: ReactPointerEvent<HTMLButtonElement>) => {
      if (event.button !== 0 && event.pointerType === 'mouse') return;
      if (locked) return;
      event.preventDefault();
      event.stopPropagation();
      setDragState({ id, over: id, x: event.clientX, y: event.clientY });
      const onMove = (e: PointerEvent) => {
        const current = dragRef.current;
        if (!current) return;
        const stack = document.elementsFromPoint(e.clientX, e.clientY);
        let overId: OverviewCardId | undefined;
        for (const node of stack) {
          const card = (node as HTMLElement).closest?.<HTMLElement>('.ov-card');
          const candidate = card?.dataset.cardId as OverviewCardId | undefined;
          if (candidate && candidate !== id) {
            overId = candidate;
            break;
          }
        }
        setDragState({ ...current, x: e.clientX, y: e.clientY, over: overId || current.over });
      };
      const finish = (commit: boolean) => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
        window.removeEventListener('keydown', onKey);
        const current = dragRef.current;
        setDragState(null);
        if (commit && current && current.over !== current.id) deckStore.moveOverviewCard(current.id, current.over);
      };
      const onUp = () => finish(true);
      const onCancel = () => finish(false);
      const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape') finish(false);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
      window.addEventListener('keydown', onKey);
    },
    [locked, setDragState],
  );

  const handleDragKey = useCallback((id: OverviewCardId) => (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (locked) return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      event.preventDefault();
      deckStore.shiftOverviewCard(id, -1);
    } else if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      event.preventDefault();
      deckStore.shiftOverviewCard(id, 1);
    }
  }, [locked]);

  /** Pointer-based resize: right edge changes the column span, bottom edge the minimum height, corner both. */
  const startResize = useCallback(
    (id: OverviewCardId, axis: ResizeAxis, current: OverviewCardLayout) => (event: ReactPointerEvent<HTMLButtonElement>) => {
      if (locked) return;
      if (event.button !== 0 && event.pointerType === 'mouse') return;
      event.preventDefault();
      event.stopPropagation();
      const grid = gridRef.current;
      const card = event.currentTarget.closest<HTMLElement>('.ov-card');
      if (!grid || !card) return;
      const gridStyle = getComputedStyle(grid);
      const gap = parseFloat(gridStyle.columnGap || gridStyle.gap || '16') || 16;
      const gridWidth = grid.getBoundingClientRect().width;
      const perCol = (gridWidth - gap * (OVERVIEW_COLS - 1)) / OVERVIEW_COLS + gap;
      const meta = OVERVIEW_CARD_META[id];
      const startX = event.clientX;
      const startY = event.clientY;
      const startCols = current.cols;
      const startHeight = card.getBoundingClientRect().height;
      // Auto height is measured once, before the drag starts (temporarily clearing the inline minHeight).
      const autoHeight = measureAutoHeight(card);
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // pointer capture is best-effort (synthetic events in tests may not have an active pointer)
      }
      setResizing({ id, axis });
      let moved = false;
      const onMove = (e: PointerEvent) => {
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        // Ignore the tiny jitter of a plain click so it never pins the current size as a custom layout.
        if (!moved && Math.abs(dx) < 3 && Math.abs(dy) < 3) return;
        moved = true;
        const patch: { cols?: number; minH?: number } = {};
        if (axis === 'x' || axis === 'xy') {
          const deltaCols = Math.round(dx / perCol);
          patch.cols = clamp(startCols + deltaCols, meta.minCols, OVERVIEW_COLS);
        }
        if (axis === 'y' || axis === 'xy') {
          const raw = startHeight + dy;
          // Snap to 8px steps. Anything at or below the auto height clears the floor instead of
          // storing a value that is already smaller than the content (no hidden stale heights / jumps).
          const snapped = Math.round(raw / 8) * 8;
          patch.minH = snapped > autoHeight ? clamp(snapped, MIN_CARD_HEIGHT, MAX_CARD_HEIGHT) : 0;
        }
        deckStore.resizeOverviewCard(id, patch);
      };
      const finish = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', finish);
        setResizing(null);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', finish);
      window.addEventListener('pointercancel', finish);
    },
    [locked],
  );

  const handleResizeKey = useCallback(
    (id: OverviewCardId, axis: ResizeAxis, current: OverviewCardLayout) => (event: React.KeyboardEvent<HTMLButtonElement>) => {
      if (locked) return;
      const meta = OVERVIEW_CARD_META[id];
      const card = event.currentTarget.closest<HTMLElement>('.ov-card');
      const height = card ? card.getBoundingClientRect().height : 0;
      const autoHeight = measureAutoHeight(card);
      const floorFor = (raw: number) => {
        const snapped = Math.round(raw / 8) * 8;
        return snapped > autoHeight ? clamp(snapped, MIN_CARD_HEIGHT, MAX_CARD_HEIGHT) : 0;
      };
      if (event.key === 'ArrowRight' && (axis === 'x' || axis === 'xy')) {
        event.preventDefault();
        deckStore.resizeOverviewCard(id, { cols: clamp(current.cols + 1, meta.minCols, OVERVIEW_COLS) });
      } else if (event.key === 'ArrowLeft' && (axis === 'x' || axis === 'xy')) {
        event.preventDefault();
        deckStore.resizeOverviewCard(id, { cols: clamp(current.cols - 1, meta.minCols, OVERVIEW_COLS) });
      } else if (event.key === 'ArrowDown' && (axis === 'y' || axis === 'xy')) {
        event.preventDefault();
        deckStore.resizeOverviewCard(id, { minH: floorFor(height + 24) });
      } else if (event.key === 'ArrowUp' && (axis === 'y' || axis === 'xy')) {
        event.preventDefault();
        deckStore.resizeOverviewCard(id, { minH: floorFor(height - 24) });
      }
    },
    [locked],
  );

  return (
    <div className="page overview-page">
      <QuickActions onMini={onMini} />
      {quiet && (
        <div className="quiet-banner">
          <Sparkles size={14} />
          Тихий режим: звук и всплывающие уведомления выключены, счётчики скрыты. Таймер и данные продолжают работать.
        </div>
      )}

      <div className={cn('overview-editbar', locked ? 'is-locked' : 'is-editing')}>
        <span className="overview-editbar-state">
          {locked ? <Lock size={13} /> : <LockOpen size={13} />}
          {locked
            ? 'Замок правки закрыт: карточки и данные защищены от случайных изменений.'
            : 'Режим правки: тяните карточку за ручку сверху, меняйте размер за правый край, низ и угол.'}
        </span>
        {!locked && customLayout && (
          <button type="button" className="btn btn-ghost btn-sm overview-reset-btn" onClick={() => deckStore.resetOverviewLayout()}>
            <RotateCcw size={13} /> <Localized text={"Сбросить раскладку"} />
          </button>
        )}
      </div>

      <div ref={gridRef} className={cn('overview-grid', !locked && 'is-editing', drag && 'is-dragging', resizing && 'is-resizing')} data-locked={locked ? 'true' : 'false'}>
        {layout.order.map((id) => {
          const meta = OVERVIEW_CARD_META[id];
          const card = layout.cards[id] || { cols: meta.defaultCols, rows: meta.defaultRows };
          const Body = CARD_BODIES[id];
          const isDragging = drag?.id === id;
          const isTarget = !!drag && drag.id !== id && drag.over === id;
          const style = {
            gridColumn: `span ${card.cols}`,
            gridRow: `span ${card.rows || meta.defaultRows || 1}`,
            ...(card.minH ? { minHeight: `${card.minH}px` } : {}),
          };
          return (
            <div
              key={id}
              className={cn(
                'ov-card',
                `ov-${id}`,
                !locked && 'is-editing',
                isDragging && 'is-dragging',
                isTarget && 'is-drop-target',
                resizing?.id === id && 'is-resizing',
                drag && drag.over === id && drag.id !== id && 'is-drop-armed',
              )}
              style={style}
              data-card-id={id}
              data-cols={card.cols}
              data-min-h={card.minH || 0}
              data-order-index={layout.order.indexOf(id)}
            >
              {!locked && (
                <button
                  type="button"
                  className="card-drag-handle"
                  onPointerDown={startDrag(id)}
                  onKeyDown={handleDragKey(id)}
                  title="Перетащите, чтобы переместить карточку · стрелки — сдвинуть по порядку"
                  aria-label={`Переместить карточку «${meta.title}»`}
                >
                  <GripHorizontal size={15} />
                </button>
              )}

              {Body()}

              {!locked &&
                RESIZE_HANDLES.map((h) => {
                  const label =
                    h.axis === 'x' ? `Изменить ширину карточки «${meta.title}»` : h.axis === 'y' ? `Изменить высоту карточки «${meta.title}»` : `Изменить размер карточки «${meta.title}»`;
                  return (
                    <button
                      key={h.axis}
                      type="button"
                      className={cn('card-resize', h.className)}
                      onPointerDown={startResize(id, h.axis, card)}
                      onKeyDown={handleResizeKey(id, h.axis, card)}
                      onDoubleClick={(e) => {
                        e.preventDefault();
                        deckStore.resetOverviewCard(id);
                      }}
                      title={h.title}
                      aria-label={label}
                    />
                  );
                })}
            </div>
          );
        })}
      </div>

      {drag && (
        <div className="ov-drag-ghost" style={{ left: drag.x + 16, top: drag.y + 14 }} aria-hidden="true">
          <GripHorizontal size={14} />
          <span>{OVERVIEW_CARD_META[drag.id].title}</span>
          {drag.over !== drag.id && <em>→ {OVERVIEW_CARD_META[drag.over].title}</em>}
        </div>
      )}
    </div>
  );
}
