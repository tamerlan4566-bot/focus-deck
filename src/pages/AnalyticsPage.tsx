import { Localized } from '../state/language';
import { useMemo, useState, type CSSProperties } from 'react';
import { BarChart3, CalendarDays, Clock3, Flame, Info, Layers, Link2, Target, Timer } from 'lucide-react';
import { useDeck } from '../state/store';
import { isAlive } from '../types';
import {
  byDomain,
  byTopic,
  dailySeries,
  liveSessions,
  periodStats,
  sessionsInRange,
  startOfRange,
  topLinks,
  type DayPoint,
  type Slice,
} from '../lib/analytics';
import { CHART_COLORS, domainColor, topicColor } from '../lib/meta';
import { formatDateShort, formatDateTime, formatDuration, pluralRu, weekdayShort } from '../lib/time';
import { EmptyState, Monogram, cn } from '../components/ui';

const RANGES: Array<{ id: 7 | 30 | 90; label: string }> = [
  { id: 7, label: '7 дней' },
  { id: 30, label: '30 дней' },
  { id: 90, label: '90 дней' },
];

function collapseSlices(slices: Slice[], max: number): Slice[] {
  if (slices.length <= max) return slices;
  const head = slices.slice(0, max - 1);
  const tail = slices.slice(max - 1);
  const minutes = tail.reduce((sum, s) => sum + s.minutes, 0);
  const sessions = tail.reduce((sum, s) => sum + s.sessions, 0);
  const share = tail.reduce((sum, s) => sum + s.share, 0);
  return [...head, { key: '__other__', label: 'Другие домены', minutes, sessions, share }];
}

function Donut({ slices, total, quiet }: { slices: Slice[]; total: number; quiet: boolean }) {
  const collapsed = collapseSlices(slices, 6);
  const radius = 62;
  const stroke = 16;
  const circ = 2 * Math.PI * radius;
  const gap = collapsed.length > 1 ? 1.4 : 0;
  let offset = 0;
  return (
    <div className="donut-wrap">
      <div className="donut-box">
        <svg viewBox="0 0 170 170" className="donut" role="img" aria-label="Распределение минут фокуса по доменам">
          <circle cx="85" cy="85" r={radius} className="donut-track" strokeWidth={stroke} />
          {collapsed.map((slice, i) => {
            const length = Math.max(0, slice.share * circ - gap);
            const dash = `${length} ${circ - length}`;
            const dashOffset = -offset * circ;
            offset += slice.share;
            const color = slice.key === '__other__' ? '#5f6e68' : CHART_COLORS[i % CHART_COLORS.length];
            return (
              <circle
                key={slice.key}
                cx="85"
                cy="85"
                r={radius}
                className="donut-slice"
                stroke={color}
                strokeWidth={stroke}
                strokeDasharray={dash}
                strokeDashoffset={dashOffset}
                transform="rotate(-90 85 85)"
              />
            );
          })}
        </svg>
        <div className="donut-center">
          <span className="eyebrow"><Localized text={"Всего"} /></span>
          <strong>{quiet ? '—' : total > 0 ? formatDuration(total) : '0 мин'}</strong>
          <span>{quiet ? 'тихий режим' : `${slices.length} ${pluralRu(slices.length, ['домен', 'домена', 'доменов'])}`}</span>
        </div>
      </div>
      <ul className="donut-legend">
        {collapsed.map((slice, i) => {
          const color = slice.key === '__other__' ? '#5f6e68' : CHART_COLORS[i % CHART_COLORS.length];
          return (
            <li key={slice.key}>
              <span className="legend-dot" style={{ background: color }} />
              <span className="legend-name">{slice.label}</span>
              <span className="legend-share">{quiet ? '—' : `${Math.round(slice.share * 100)}%`}</span>
              <span className="legend-val">{quiet ? '—' : formatDuration(slice.minutes)}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function DailyChart({ data, quiet }: { data: DayPoint[]; quiet: boolean }) {
  const max = Math.max(25, ...data.map((d) => d.minutes));
  const labelEvery = data.length <= 7 ? 1 : data.length <= 14 ? 2 : data.length <= 31 ? 5 : 15;
  return (
    <div className={cn('daily-chart', data.length > 31 && 'is-dense')}>
      <div className="daily-bars">
        {data.map((d, i) => {
          const height = d.minutes > 0 ? Math.max(7, (d.minutes / max) * 100) : 3;
          const showLabel = i % labelEvery === 0 || i === data.length - 1;
          return (
            <div key={d.key} className={cn('daily-col', d.isToday && 'is-today', d.minutes === 0 && 'is-empty')} title={quiet ? undefined : `${formatDateShort(d.ts)}: ${formatDuration(d.minutes)} · ${d.sessions} сесс.`}>
              <div className="daily-bar-area">
                {!quiet && d.minutes > 0 && <span className="daily-tip">{d.minutes}м</span>}
                <span className="daily-bar" style={{ height: `${height}%` }} />
              </div>
              <span className="daily-label">{showLabel ? (data.length <= 7 ? weekdayShort(d.ts) : `${new Date(d.ts).getDate()}`) : ''}</span>
            </div>
          );
        })}
      </div>
      <div className="daily-foot">
        <span><Flame size={13} /> пик: {quiet ? '—' : formatDuration(max)}</span>
        <span className="daily-legend"><i className="lg-emerald" /> <Localized text={"минуты фокуса"} /> <i className="lg-amber" /> <Localized text={"сегодня"} /></span>
      </div>
    </div>
  );
}

export function AnalyticsPage() {
  const snap = useDeck();
  const quiet = snap.doc.settings.quiet;
  const [range, setRange] = useState<7 | 30 | 90>(30);

  const data = useMemo(() => {
    const now = snap.now;
    const all = liveSessions(snap.doc);
    const from = startOfRange(range, now);
    const sessions = sessionsInRange(all, from, now + 1000);
    const domains = byDomain(sessions);
    const topics = byTopic(sessions);
    const days = dailySeries(sessions, range, now);
    const links = topLinks(sessions, 5);
    const stats = periodStats(sessions);
    const allLinks = Object.values(snap.doc.links).filter(isAlive);
    const opens = allLinks.reduce((sum, l) => sum + (l.openCount || 0), 0);
    const mostOpened = [...allLinks].sort((a, b) => (b.openCount || 0) - (a.openCount || 0)).filter((l) => (l.openCount || 0) > 0)[0];
    return { sessions, domains, topics, days, links, stats, opens, mostOpened };
  }, [snap.doc, snap.now, range]);

  const { sessions, domains, topics, days, links, stats, opens, mostOpened } = data;
  const hasSessions = sessions.length > 0;
  const maxTopic = Math.max(1, ...topics.map((t) => t.minutes));
  const metricValue = (value: string) => (quiet ? '—' : value);

  const metrics = [
    { icon: Clock3, tone: 'emerald', label: 'Время в фокусе', value: metricValue(formatDuration(stats.minutes)), hint: `за ${range} ${pluralRu(range, ['день', 'дня', 'дней'])}` },
    { icon: Timer, tone: 'amber', label: 'Сессий завершено', value: metricValue(String(stats.sessions)), hint: `средняя — ${quiet ? '—' : formatDuration(stats.avgMinutes)}` },
    { icon: Target, tone: 'teal', label: 'Активных дней', value: metricValue(`${stats.activeDays} из ${range}`), hint: 'дни, где была хотя бы одна сессия' },
    { icon: Link2, tone: 'coral', label: 'Переходов из трекера', value: metricValue(String(opens)), hint: mostOpened && !quiet ? `чаще всего: ${mostOpened.domain}` : 'за всё время' },
  ];

  return (
    <div className="page analytics-page">
      <section className="card analytics-intro">
        <div>
          <div className="eyebrow"><BarChart3 size={13} /> <Localized text={"Наблюдение без оценок"} /></div>
          <h2><Localized text={"Куда уходит внимание"} /></h2>
          <p>
            Focus Deck не делит темы на «полезные» и «бесполезные» и ничего не блокирует. Здесь только факты:
            сколько минут фокуса получил каждый домен и тема, когда вы были в ритме и к каким ссылкам возвращались.
          </p>
        </div>
        <div className="seg-control range-control" role="tablist" aria-label="Период аналитики">
          {RANGES.map((r) => (
            <button key={r.id} type="button" role="tab" aria-selected={range === r.id} className={cn('seg-item', range === r.id && 'is-active')} onClick={() => setRange(r.id)}>
              {r.label}
            </button>
          ))}
        </div>
      </section>

      {quiet && (
        <div className="quiet-banner"><Info size={14} /> <Localized text={"Тихий режим скрывает числа и подсказки. Форма графиков остаётся видимой."} /></div>
      )}

      <div className="metric-grid">
        {metrics.map(({ icon: Icon, tone, label, value, hint }) => (
          <div key={label} className={cn('card metric-card', `metric-${tone}`)}>
            <span className="metric-icon"><Icon size={18} /></span>
            <span className="metric-label">{label}</span>
            <strong className="metric-value">{value}</strong>
            <span className="metric-hint">{hint}</span>
          </div>
        ))}
      </div>

      <div className="analytics-grid">
        <section className="card analytics-card">
          <div className="card-head">
            <div>
              <div className="eyebrow"><Localized text={"Распределение минут"} /></div>
              <h2 className="card-title"><Localized text={"По доменам"} /></h2>
            </div>
            <span className="card-note">{quiet ? 'тихо' : `${domains.length} ${pluralRu(domains.length, ['домен', 'домена', 'доменов'])}`}</span>
          </div>
          {hasSessions ? (
            <Donut slices={domains} total={stats.minutes} quiet={quiet} />
          ) : (
            <EmptyState icon={<Layers size={22} />} title="Пока нет завершённых сессий" text="Запустите Pomodoro и доведите фазу фокуса до конца — минуты появятся в аналитике." />
          )}
        </section>

        <section className="card analytics-card">
          <div className="card-head">
            <div>
              <div className="eyebrow"><Localized text={"Темы и контексты"} /></div>
              <h2 className="card-title"><Localized text={"По темам"} /></h2>
            </div>
            <span className="card-note"><Localized text={"минуты фокуса"} /></span>
          </div>
          {hasSessions ? (
            <ul className="topic-bars">
              {topics.slice(0, 8).map((t) => (
                <li key={t.key}>
                  <div className="topic-bar-head">
                    <span className="topic-name"><i style={{ background: topicColor(t.label) }} />{t.label}</span>
                    <span className="topic-val">{quiet ? '—' : `${formatDuration(t.minutes)} · ${Math.round(t.share * 100)}%`}</span>
                  </div>
                  <div className="topic-track">
                    <span className="topic-fill" style={{ width: `${Math.max(4, (t.minutes / maxTopic) * 100)}%`, background: `linear-gradient(90deg, ${topicColor(t.label)}cc, ${topicColor(t.label)}66)` }} />
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState icon={<Layers size={22} />} title="Темы появятся здесь" text="Тема берётся из задачи плана или привязанной к ней ссылки." />
          )}
          <div className="analytics-note">
            <Info size={13} /> Темы и домены определяются по активной задаче плана и привязанной к ней ссылке.
          </div>
        </section>

        <section className="card analytics-card analytics-daily">
          <div className="card-head">
            <div>
              <div className="eyebrow"><Localized text={"Ритм"} /></div>
              <h2 className="card-title"><Localized text={"Фокус по дням"} /></h2>
            </div>
            <span className="card-note"><CalendarDays size={13} /> <Localized text={"последние"} /> {range} {pluralRu(range, ['день', 'дня', 'дней'])}</span>
          </div>
          <DailyChart data={days} quiet={quiet} />
        </section>

        <section className="card analytics-card analytics-top">
          <div className="card-head">
            <div>
              <div className="eyebrow"><Localized text={"Куда возвращались"} /></div>
              <h2 className="card-title"><Localized text={"Топ ссылок по времени"} /></h2>
            </div>
          </div>
          {links.length === 0 ? (
            <EmptyState icon={<Link2 size={22} />} title="Список пока пуст" text="Свяжите задачу плана со ссылкой — и она появится в рейтинге внимания." />
          ) : (
            <ol className="top-links">
              {links.map((item, idx) => (
                <li key={item.key}>
                  <span className="top-rank">{idx + 1}</span>
                  <Monogram domain={item.domain || item.label} size="sm" />
                  <span className="top-main">
                    <strong>{item.label}</strong>
                    <span>{item.domain || 'без домена'} · {item.sessions} {pluralRu(item.sessions, ['сессия', 'сессии', 'сессий'])}</span>
                  </span>
                  <span className="top-minutes">{quiet ? '—' : formatDuration(item.minutes)}</span>
                </li>
              ))}
            </ol>
          )}
          <div className="analytics-footnote">
            <Info size={13} />
            <span>
              Минуты фокуса берутся из завершённых Pomodoro-сессий. Открытия ссылок считаются с момента появления трекера.
              {sessions.length > 0 && !quiet ? ` Последняя сессия: ${formatDateTime(sessions[sessions.length - 1].endedAt)}.` : ''}
            </span>
          </div>
        </section>
      </div>
    </div>
  );
}
