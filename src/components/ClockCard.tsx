import { Localized } from '../state/language';
import { Globe2 } from 'lucide-react';
import { useDeck } from '../state/store';
import { formatClock, formatDateLong, timezoneLabel } from '../lib/time';

export function ClockCard() {
  const snap = useDeck();
  const local = formatClock(snap.now);
  const utc = formatClock(snap.now, 'UTC');
  const hhmm = local.slice(0, 5);
  const ss = local.slice(5);
  const tz = timezoneLabel(snap.now);

  return (
    <section className="card clock-card" aria-label="Местное время и UTC">
      <div className="clock-head">
        <div className="eyebrow"><Localized text={"Местное время"} /></div>
        <span className="clock-tz">
          <Globe2 size={13} />
          {tz || 'локальный пояс'}
        </span>
      </div>
      <div className="clock-time" aria-label={`Местное время ${local}`}>
        <span className="clock-hm">{hhmm}</span>
        <span className="clock-sec">{ss}</span>
      </div>
      <div className="clock-foot">
        <span className="clock-date">{formatDateLong(snap.now)}</span>
        <span className="utc-pill">
          <span className="utc-dot" />
          UTC <strong>{utc}</strong>
        </span>
      </div>
      <div className="clock-glow" aria-hidden="true" />
    </section>
  );
}
