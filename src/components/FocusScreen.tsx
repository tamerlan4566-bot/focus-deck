import { useCallback, useEffect, useRef, useState } from 'react';
import { Maximize2, Minimize2, Pause, Play, RotateCcw, Volume2, X } from 'lucide-react';
import { deckStore, useDeck } from '../state/store';
import { useLanguage } from '../state/language';
import { formatCountdown } from '../lib/time';
import { isAlive, type SoundId } from '../types';
import { SOUND_META } from '../lib/meta';

export function useFocusScreen() {
  const [fullscreen, setFullscreen] = useState(Boolean(document.fullscreenElement));
  const [focus, setFocus] = useState(false);
  const fullscreenRef = useRef(false);
  const enteredForFocus = useRef(false);
  const focusRef = useRef(false);
  const changeFullscreen = useCallback((active: boolean) => {
    const bridge = window.focusDeck;
    if (bridge?.setFullscreen) {
      void bridge.setFullscreen(active).catch(() => undefined);
    } else if (active && document.documentElement.requestFullscreen) {
      void document.documentElement.requestFullscreen().catch(() => { enteredForFocus.current = false; });
    } else if (!active && document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
    }
  }, []);
  const closeFocus = useCallback(() => {
    focusRef.current = false;
    setFocus(false);
    if (enteredForFocus.current) changeFullscreen(false);
    enteredForFocus.current = false;
  }, [changeFullscreen]);
  const toggleFullscreen = useCallback(() => {
    const next = !fullscreenRef.current;
    if (!next) {
      focusRef.current = false;
      setFocus(false);
      enteredForFocus.current = false;
    }
    changeFullscreen(next);
  }, [changeFullscreen]);
  const openFocus = useCallback(() => {
    if (focusRef.current) return;
    focusRef.current = true;
    setFocus(true);
    enteredForFocus.current = !fullscreenRef.current;
    if (enteredForFocus.current) changeFullscreen(true);
  }, [changeFullscreen]);
  useEffect(() => {
    const update = (active: boolean) => {
      fullscreenRef.current = active;
      setFullscreen(active);
      if (!active && focusRef.current && enteredForFocus.current) {
        focusRef.current = false;
        enteredForFocus.current = false;
        setFocus(false);
      }
    };
    const bridge = window.focusDeck;
    const unsubscribe = bridge?.onFullscreenChange?.(update);
    const onChange = () => { if (!bridge) update(Boolean(document.fullscreenElement)); };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'F11' && !bridge && document.fullscreenEnabled) {
        event.preventDefault();
        toggleFullscreen();
      } else if (event.key === 'Escape' && focusRef.current) {
        event.preventDefault();
        closeFocus();
      } else if (event.key === 'Escape' && fullscreenRef.current) {
        event.preventDefault();
        changeFullscreen(false);
      }
    };
    document.addEventListener('fullscreenchange', onChange);
    window.addEventListener('keydown', onKey);
    return () => {
      unsubscribe?.();
      document.removeEventListener('fullscreenchange', onChange);
      window.removeEventListener('keydown', onKey);
    };
  }, [changeFullscreen, closeFocus, toggleFullscreen]);
  return { fullscreen, focus, toggleFullscreen, openFocus, closeFocus };
}

export function FocusScreen({ onClose }: { onClose: () => void }) {
  const { t } = useLanguage();
  const snap = useDeck();
  const { timer, doc, activePlanId } = snap;
  const task = activePlanId ? doc.plan[activePlanId] : undefined;
  const [visible, setVisible] = useState(true);
  const controls = useRef<HTMLDivElement>(null);
  const screen = useRef<HTMLElement>(null);
  const duration = (timer.mode === 'focus' ? doc.settings.focusMin : timer.mode === 'break' ? doc.settings.breakMin : doc.settings.longBreakMin) * 60;
  const progress = Math.min(100, Math.max(0, 100 * (1 - timer.remainingSec / Math.max(1, duration))));
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    screen.current?.focus();
    return () => { if (previous?.isConnected) previous.focus(); };
  }, []);
  useEffect(() => {
    let timeout: ReturnType<typeof setTimeout>;
    const reveal = () => {
      setVisible(true);
      clearTimeout(timeout);
      timeout = setTimeout(() => {
        if (!controls.current?.contains(document.activeElement) && !controls.current?.matches(':hover')) setVisible(false);
      }, 3000);
    };
    reveal();
    window.addEventListener('pointermove', reveal);
    window.addEventListener('pointerdown', reveal);
    window.addEventListener('keydown', reveal);
    return () => {
      clearTimeout(timeout);
      window.removeEventListener('pointermove', reveal);
      window.removeEventListener('pointerdown', reveal);
      window.removeEventListener('keydown', reveal);
    };
  }, []);
  return (
    <section ref={screen} tabIndex={-1} role="dialog" aria-modal="true"
      className={'focus-screen' + (visible ? ' focus-controls-visible' : '')} aria-label={t('Режим фокуса')}
      onKeyDown={event => {
        if (event.key !== 'Tab') return;
        const items = Array.from(controls.current?.querySelectorAll<HTMLElement>('button, select, [tabindex="0"]') ?? []);
        if (!items.length) return;
        const index = items.indexOf(document.activeElement as HTMLElement);
        if (event.shiftKey && index <= 0) { event.preventDefault(); items[items.length - 1].focus(); }
        else if (!event.shiftKey && (index < 0 || index === items.length - 1)) { event.preventDefault(); items[0].focus(); }
      }}>
      <div className="focus-screen-glow" aria-hidden="true" />
      <div className="focus-screen-center">
        <p className="focus-screen-eyebrow">{t(timer.mode === 'focus' ? 'Фокус' : timer.mode === 'break' ? 'Перерыв' : 'Отдых')}</p>
        <div className="focus-screen-clock" aria-live="off">{formatCountdown(timer.remainingSec)}</div>
        <div className="focus-screen-progress" role="progressbar" aria-label={t('Прогресс таймера')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress)}>
          <span style={{ width: progress + '%' }} />
        </div>
        <p className="focus-screen-task">{isAlive(task) ? task.title : t('Свободный фокус')}</p>
      </div>
      <div className="focus-screen-controls" ref={controls} onFocus={() => setVisible(true)}>
        <button type="button" className="btn btn-primary" onClick={() => deckStore.toggleTimer()}>
          {timer.running ? <Pause size={18} /> : <Play size={18} />} {t(timer.running ? 'Пауза' : timer.remainingSec === duration ? 'Начать фокус' : 'Продолжить')}
        </button>
        <button type="button" className="icon-btn" title={t('Сбросить этап')} aria-label={t('Сбросить этап')} onClick={() => deckStore.resetTimer()}><RotateCcw size={18} /></button>
        <label className="focus-sound-select">
          <Volume2 size={17} />
          <select aria-label={t('Фоновый звук')} value={doc.settings.sound} onChange={e => deckStore.setSound(e.target.value as SoundId)}>
            {(Object.keys(SOUND_META) as SoundId[]).map(id => <option key={id} value={id}>{t(SOUND_META[id].label)}</option>)}
          </select>
        </label>
        <button type="button" className="icon-btn" title={t('Выйти из режима фокуса')} aria-label={t('Выйти из режима фокуса')} onClick={onClose}><X size={18} /></button>
      </div>
      <div className="focus-screen-exit-hint">Esc · {t('Выход')}</div>
    </section>
  );
}

export function FullscreenButton({ active, onClick }: { active: boolean; onClick: () => void }) {
  const { t } = useLanguage();
  const label = t(active ? 'Выйти из полного экрана' : 'Полный экран');
  return <button type="button" className="icon-btn" title={label + ' (F11)'} aria-label={label} aria-pressed={active} onClick={onClick}>
    {active ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
  </button>;
}
