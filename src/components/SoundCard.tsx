import { SoundMixerPanel } from './SoundMixerPanel';
import { getSoundMix } from '../lib/soundMix';
import { useEffect, useRef } from 'react';
import { AudioLines, CloudRain, Flame, Moon, Volume1, Volume2, VolumeX, Waves, Wind } from 'lucide-react';
import { deckStore, useDeck } from '../state/store';
import { SOUND_META } from '../lib/meta';
import type { SoundId } from '../types';
import { cn } from './ui';
import { useLanguage } from '../state/language';

const SOUNDS: Array<{ id: SoundId; icon: typeof CloudRain }> = [
  { id: 'silence', icon: VolumeX },
  { id: 'rain', icon: CloudRain },
  { id: 'pink', icon: AudioLines },
  { id: 'fire', icon: Flame },
  { id: 'wind', icon: Wind },
  { id: 'ocean', icon: Waves },
];

function SoundVisualizer({ sound, paused }: { sound: SoundId; paused: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let raf = 0;
    let running = true;
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const resize = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const rect = canvas.getBoundingClientRect();
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    ro?.observe(canvas);
    const start = performance.now();

    const draw = (now: number) => {
      if (!running) return;
      const rect = canvas.getBoundingClientRect();
      const w = rect.width;
      const h = rect.height;
      ctx.clearRect(0, 0, w, h);
      const t = (now - start) / 1000;
      const bars = Math.max(24, Math.floor(w / 7));
      const gap = 3;
      const barW = Math.max(2, (w - gap * (bars - 1)) / bars);
      const active = !paused && sound !== 'silence' && !reduced;
      for (let i = 0; i < bars; i++) {
        const x = i * (barW + gap);
        const u = i / Math.max(1, bars - 1);
        let level: number;
        if (sound === 'silence' || paused) {
          level = 0.1 + 0.05 * Math.sin(i * 1.7 + t * 0.6);
        } else if (sound === 'rain') {
          level =
            0.24 +
            0.2 * Math.sin(u * 11 + t * 2.1) * Math.sin(u * 5.3 - t * 0.8) +
            0.13 * Math.sin(i * 2.7 + t * 5.2) +
            0.08 * Math.sin(t * 9 + i);
        } else if (sound === 'pink') {
          level =
            0.32 +
            0.24 * Math.sin(u * 7 - t * 1.2) +
            0.14 * Math.sin(u * 17 + t * 1.9) +
            0.07 * Math.sin(i * 3.1 + t * 3.4);
        } else if (sound === 'fire') {
          level = 0.18 + 0.18 * Math.sin(i * 0.7 + t * 1.2) + 0.42 * Math.pow(Math.max(0, Math.sin(i * 4.3 + t * 7)), 8);
        } else if (sound === 'wind') {
          level = 0.3 + 0.27 * Math.sin(u * 8 + t * 0.55) + 0.12 * Math.sin(u * 19 - t * 0.9);
        } else {
          level = 0.28 + 0.32 * Math.sin(u * 5 + t * 0.65) + 0.15 * Math.sin(u * 11 - t * 0.42);
        }
        const amp = active ? Math.max(0.06, Math.min(1, Math.abs(level))) : Math.max(0.06, Math.abs(level) * 0.6);
        const barH = Math.max(2, amp * (h - 4));
        const y = (h - barH) / 2;
        const grad = ctx.createLinearGradient(0, y, 0, y + barH);
        if (sound === 'pink' || sound === 'fire') {
          grad.addColorStop(0, 'rgba(247, 163, 75, 0.95)');
          grad.addColorStop(1, 'rgba(247, 163, 75, 0.28)');
        } else if (sound === 'rain' || sound === 'wind') {
          grad.addColorStop(0, 'rgba(73, 227, 164, 0.95)');
          grad.addColorStop(1, 'rgba(73, 227, 164, 0.25)');
        } else {
          grad.addColorStop(0, 'rgba(141, 155, 149, 0.55)');
          grad.addColorStop(1, 'rgba(141, 155, 149, 0.16)');
        }
        ctx.fillStyle = grad;
        const r = Math.min(2, barW / 2);
        ctx.beginPath();
        ctx.roundRect(x, y, barW, barH, r);
        ctx.fill();
      }
      if (!reduced) raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => {
      running = false;
      cancelAnimationFrame(raf);
      ro?.disconnect();
    };
  }, [sound, paused]);

  return <canvas ref={canvasRef} className="sound-viz" aria-hidden="true" />;
}

export function SoundCard() {
  const { t } = useLanguage();
  const snap = useDeck();
  const settings = snap.doc.settings;
  const quiet = settings.quiet;
  const volume = Math.round(settings.volume * 100);
  const VolumeIcon = volume === 0 ? VolumeX : volume < 55 ? Volume1 : Volume2;

  return (
    <section className="card sound-card" aria-label={t('Фоновый шум')}>
      <div className="card-head sound-head">
        <div>
          <div className="eyebrow">{t('Фоновый шум')}</div>
          <h2 className="card-title">{t('Атмосфера')}</h2>
        </div>
        <span className="sound-state">
          {quiet ? 'выключен тихим режимом' : SOUND_META[settings.sound].hint}
        </span>
      </div>

      <div className="sound-viz-wrap">
        <SoundVisualizer sound={settings.sound} paused={quiet} />
      </div>

      <div className="sound-options" role="radiogroup" aria-label={t("Выбор фонового шума")}>
        {SOUNDS.map(({ id, icon: Icon }) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={!getSoundMix().enabled && settings.sound === id}
            className={cn('sound-option', !getSoundMix().enabled && settings.sound === id && 'is-active', `sound-${id}`)}
            onClick={() => deckStore.setSound(id)}
          >
            <Icon size={17} />
            <span>{t(SOUND_META[id].label)}</span>
          </button>
        ))}
      </div>

      <SoundMixerPanel />
      <div className={cn('sound-volume', quiet && 'is-muted')}>
        <VolumeIcon size={17} />
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={volume}
          aria-label={t("Громкость фонового шума")}
          onChange={(e) => deckStore.setVolume(Number(e.target.value) / 100)}
          style={{ '--val': `${volume}%` } as React.CSSProperties}
        />
        <span className="sound-vol-val">{volume}%</span>
      </div>

      {quiet && (
        <div className="sound-quiet-note">
          <Moon size={13} /> {t('Тихий режим приглушает звук и уведомления')}
        </div>
      )}
    </section>
  );
}
