import { isAlive } from '../types';
import { startOfDay } from '../lib/time';
import { useLanguage } from '../state/language';
import { Localized } from '../state/language';
import { ArrowUpRight, Flame, Link2, Timer } from 'lucide-react';
import { useDeck } from '../state/store';
import { useUi } from '../state/ui';
import { dailySeries, liveSessions, todayStats } from '../lib/analytics';
import { formatDuration } from '../lib/time';
import { cn } from './ui';

export function StatsCard() {
  const { t } = useLanguage();
  const snap = useDeck();
  const ui = useUi();
  const doc = snap.doc;
  const quiet = doc.settings.quiet;
  const today = todayStats(doc, snap.now);
  const completedToday = Object.values(doc.plan).filter(p => isAlive(p) && p.done && p.updatedAt >= startOfDay(snap.now)).length;
  const series = dailySeries(liveSessions(doc), 7, snap.now);
  const max = Math.max(25, ...series.map((d) => d.minutes));
  const goalShare = Math.min(100, (today.sessions / Math.max(1, doc.settings.dailyGoal)) * 100);
  const activeLinks = Object.values(doc.links).filter((l) => !l._x && l.status === 'active').length;

  return (
    <section className="card stats-card" aria-label="Итоги дня">
      <div className="card-head">
        <div>
          <div className="eyebrow"><Localized text={"Сегодня"} /></div>
          <h2 className="card-title"><Localized text={"Ритм дня"} /></h2>
        </div>
        <span className="stats-goal">{quiet ? 'тихо' : `${Math.round(goalShare)}% цели`}</span>
      </div>

      <div className="stats-list">
        <div className="stat-row">
          <span className="stat-icon stat-icon-emerald"><Timer size={16} /></span>
          <span className="stat-label"><Localized text={"Сессии фокуса"} /></span>
          <span className="stat-value">{quiet ? '—' : <>{today.sessions}<small> / {doc.settings.dailyGoal}</small></>}</span>
        </div>
        <div className="stat-row">
          <span className="stat-icon stat-icon-amber"><Flame size={16} /></span>
          <span className="stat-label"><Localized text={"Время в фокусе"} /></span>
          <span className="stat-value">{quiet ? '—' : formatDuration(today.minutes)}</span>
        </div>
        <div className="stat-row">
          <span className="stat-icon stat-icon-teal"><Link2 size={16} /></span>
          <span className="stat-label"><Localized text={"Ссылок в работе"} /></span>
          <span className="stat-value">{quiet ? '—' : activeLinks}</span>
        </div>
      </div>

      {!quiet && <div className="stat-row"><span className="stat-label">{t('Завершено задач сегодня')}</span><span className="stat-value">{completedToday}</span></div>}
      <div className="stats-spark">
        <div className="spark-head">
          <span className="eyebrow"><Localized text={"7 дней"} /></span>
          <button type="button" className="link-btn" onClick={() => ui.navigate('analytics')}>
            <Localized text={"Аналитика"} /> <ArrowUpRight size={13} />
          </button>
        </div>
        <div className="spark-bars" aria-hidden="true">
          {series.map((d) => (
            <span key={d.key} className={cn('spark-col', d.isToday && 'is-today')}>
              <span className="spark-bar" style={{ height: `${Math.max(8, (d.minutes / max) * 100)}%` }} />
            </span>
          ))}
        </div>
      </div>
    </section>
  );
}
