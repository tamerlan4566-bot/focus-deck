import { ArrowRight, ArrowUpRight, Plus, Quote, Sparkles } from 'lucide-react';
import { useDeck } from '../state/store';
import { useUi } from '../state/ui';
import { isAlive } from '../types';
import { LINK_STATUS_META } from '../lib/meta';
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
          <div className="eyebrow">Трекер ссылок</div>
          <h2 className="card-title">В работе и очереди</h2>
        </div>
        <button type="button" className="text-link" onClick={() => ui.navigate('links')}>
          Все ссылки <ArrowRight size={14} />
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
          <div className="eyebrow">Архив находок</div>
          <h2 className="card-title">Свежие заметки</h2>
        </div>
        <button type="button" className="text-link" onClick={() => ui.navigate('finds')}>
          Открыть архив <ArrowRight size={14} />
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

export function OverviewPage() {
  const snap = useDeck();
  const quiet = snap.doc.settings.quiet;
  return (
    <div className="page overview-page">
      {quiet && (
        <div className="quiet-banner">
          <Sparkles size={14} />
          Тихий режим: звук и всплывающие уведомления выключены, счётчики скрыты. Таймер и данные продолжают работать.
        </div>
      )}
      <div className="overview-grid">
        <div className="ov-timer"><TimerCard /></div>
        <div className="ov-clock"><ClockCard /></div>
        <div className="ov-sound"><SoundCard /></div>
        <div className="ov-plan"><FocusPlanCard /></div>
        <div className="ov-external"><ExternalAppCard /></div>
        <div className="ov-stats"><StatsCard /></div>
        <div className="ov-recent-links"><RecentLinks /></div>
        <div className="ov-recent-finds"><RecentFinds /></div>
      </div>
    </div>
  );
}
