import { Localized } from '../state/language';
import { Check, Minus, Pause, Play, Plus, RotateCcw, SkipForward, Sparkles, TimerReset } from 'lucide-react';
import { deckStore, useDeck } from '../state/store';
import { isAlive } from '../types';
import { TIMER_META } from '../lib/meta';
import { formatCountdown, formatTimeHM } from '../lib/time';
import { todayStats } from '../lib/analytics';
import { cn } from './ui';
import { useLanguage } from '../state/language';

const MODE_TABS: Array<{ id: 'focus' | 'break' | 'longBreak'; label: string }> = [
  { id: 'focus', label: 'Фокус' },
  { id: 'break', label: 'Перерыв' },
  { id: 'longBreak', label: 'Отдых' },
];

export function TimerCard() {
  const { t } = useLanguage();
  const snap = useDeck();
  const { timer, doc, activePlanId, quiet } = { ...snap, quiet: snap.doc.settings.quiet };
  const settings = doc.settings;
  const duration =
    timer.mode === 'focus'
      ? settings.focusMin * 60
      : timer.mode === 'break'
        ? settings.breakMin * 60
        : settings.longBreakMin * 60;
  const progress = timer.running || timer.remainingSec < duration ? 1 - timer.remainingSec / Math.max(1, duration) : 0;
  const radius = 132;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - Math.min(1, Math.max(0, progress)));

  const plans = Object.values(doc.plan)
    .filter(isAlive)
    .sort((a, b) => a.createdAt - b.createdAt);
  const activeTask = activePlanId ? doc.plan[activePlanId] : undefined;
  const active = isAlive(activeTask) ? activeTask : undefined;
  const linked = active?.linkId ? doc.links[active.linkId] : undefined;
  const linkedAlive = isAlive(linked) ? linked : undefined;

  const today = todayStats(doc, snap.now);
  const goal = Math.max(1, Math.round(settings.dailyGoal));
  const dots = Math.min(Math.max(goal, 4), 16);
  const statusText = timer.running
    ? timer.mode === 'focus'
      ? 'Поток идёт'
      : 'Восстанавливаемся'
    : timer.remainingSec === duration
      ? 'Готов к старту'
      : 'На паузе';

  const changeFocus = (delta: number) => {
    const next = Math.min(120, Math.max(5, settings.focusMin + delta));
    if (next !== settings.focusMin) deckStore.updateSettings({ focusMin: next });
  };

  return (
    <section className={cn('card timer-card', timer.running && 'is-running', `timer-mode-${timer.mode}`)} aria-label="Pomodoro-таймер">
      <div className="card-head timer-head">
        <div>
          <div className="eyebrow">{t('Таймер внимания')}</div>
          <h2 className="card-title">Pomodoro</h2>
        </div>
        <div className="seg-control" role="tablist" aria-label="Режим таймера">
          {MODE_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={timer.mode === tab.id}
              className={cn('seg-item', timer.mode === tab.id && 'is-active', `seg-${tab.id}`)}
              onClick={() => deckStore.setTimerMode(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <div className="timer-body">
        <div className="timer-ring-wrap">
          <svg className="timer-ring" viewBox="0 0 300 300" role="img" aria-label={`Осталось ${formatCountdown(timer.remainingSec)}`}>
            <defs>
              <linearGradient id="timer-grad-focus" x1="40" y1="40" x2="260" y2="260" gradientUnits="userSpaceOnUse">
                <stop stopColor="#43E3A0" />
                <stop offset="0.58" stopColor="#8FE39B" />
                <stop offset="1" stopColor="#F7A34B" />
              </linearGradient>
              <linearGradient id="timer-grad-break" x1="40" y1="40" x2="260" y2="260" gradientUnits="userSpaceOnUse">
                <stop stopColor="#F7A34B" />
                <stop offset="1" stopColor="#FFD48A" />
              </linearGradient>
              <filter id="timer-glow" x="-30%" y="-30%" width="160%" height="160%">
                <feGaussianBlur stdDeviation="5" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>
            <circle cx="150" cy="150" r={radius + 13} className="ring-ticks" />
            <circle cx="150" cy="150" r={radius} className="ring-track" />
            <circle
              cx="150"
              cy="150"
              r={radius}
              className="ring-progress"
              stroke={timer.mode === 'focus' ? 'url(#timer-grad-focus)' : 'url(#timer-grad-break)'}
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
              filter="url(#timer-glow)"
              transform="rotate(-90 150 150)"
            />
          </svg>
          <div className="timer-center">
            <div className={cn('timer-mode-label', `mode-${timer.mode}`)}>{TIMER_META[timer.mode].short}</div>
            <div className="timer-time" aria-live="off">{formatCountdown(timer.remainingSec)}</div>
            <div className={cn('timer-status', timer.running && 'is-live')}>
              <span className="status-dot" />
              {t(statusText)}
            </div>
          </div>
        </div>

        <div className="timer-side">
          <div className="timer-now">
            <div className="eyebrow">{t('Сейчас в фокусе')}</div>
            <div className="timer-task-title">{active ? active.title : t('Свободный фокус')}</div>
            <div className="timer-task-meta">
              {active && linkedAlive ? `${linkedAlive.domain} · ${linkedAlive.topic}` : active ? t('Задача без привязанной ссылки') : t('Без привязки — просто работайте над главным')}
            </div>
          </div>

          <label className="timer-picker">
            <span className="sr-only">Задача из плана</span>
            <TimerReset size={15} />
            <select
              value={activePlanId ?? ''}
              onChange={(e) => deckStore.setActivePlan(e.target.value || null)}
              aria-label={t("Выбрать задачу из плана фокуса")}
            >
              <option value="">{t('Свободный фокус')}</option>
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.done ? '✓ ' : ''}{p.title} · {Math.min(p.donePomodoros, p.pomodoros)}/{p.pomodoros}
                </option>
              ))}
            </select>
          </label>

          <div className="session-block">
            <div className="session-row">
              <span className="eyebrow">{t('Сессии сегодня')}</span>
              <span className="session-count">
                {quiet ? '—' : <>{today.sessions}<small> / {goal}</small></>}
              </span>
            </div>
            <div className="session-dots" aria-hidden="true">
              {Array.from({ length: dots }).map((_, i) => (
                <span key={i} className={cn('session-dot', !quiet && i < today.sessions && 'is-filled', !quiet && i === today.sessions && 'is-next')} />
              ))}
            </div>
            {!quiet && today.sessions > dots && <span className="session-extra">+{today.sessions - dots} сверх цели</span>}
          </div>

          <div className="timer-controls-row">
            <div className="dur-stepper" aria-label={t("Длительность фокуса")}>
              <button type="button" className="stepper-btn" onClick={() => changeFocus(-5)} aria-label={t("Уменьшить фокус на 5 минут")} disabled={settings.focusMin <= 5}>
                <Minus size={14} />
              </button>
              <span className="stepper-value">{settings.focusMin} <Localized text={"мин"} /></span>
              <button type="button" className="stepper-btn" onClick={() => changeFocus(5)} aria-label={t("Увеличить фокус на 5 минут")} disabled={settings.focusMin >= 120}>
                <Plus size={14} />
              </button>
            </div>
            <div className="timer-next">
              <span className="eyebrow">{t('Дальше')}</span>
              <span>{timer.running && timer.endsAt ? `${timer.mode === 'focus' ? 'перерыв' : 'фокус'} в ${formatTimeHM(timer.endsAt)}` : t("после старта")}</span>
            </div>
          </div>

          <div className="timer-actions">
            {!timer.running && (
              <button
                type="button"
                className="btn btn-ghost btn-quick-start"
                onClick={() => {
                  deckStore.setTimerMode('focus');
                  deckStore.startTimer();
                }}
                title={t("Запустить фокус с текущей задачей и выбранным звуком")}
              >
                <Sparkles size={16} /> {t('Быстрый старт')}
              </button>
            )}
            <button
              type="button"
              className={cn('btn btn-primary btn-timer', timer.running && 'is-pause')}
              onClick={() => (timer.running ? deckStore.pauseTimer() : deckStore.startTimer())}
            >
              {timer.running ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
              {t(timer.running ? 'Пауза' : timer.remainingSec === duration ? 'Начать фокус' : 'Продолжить')}
            </button>
            <button type="button" className="icon-btn icon-btn-lg" onClick={() => deckStore.resetTimer()} title={t("Сбросить этап")} aria-label={t("Сбросить этап")}>
              <RotateCcw size={18} />
            </button>
            <button type="button" className="icon-btn icon-btn-lg" onClick={() => deckStore.skipTimer()} title={t("Пропустить этап")} aria-label={t("Пропустить этап")}>
              <SkipForward size={18} />
            </button>
          </div>
          {activeTask && activeTask.done && (
            <div className="timer-done-note">
              <Check size={14} /> Задача уже выполнена — выберите следующую или начните свободный фокус
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
