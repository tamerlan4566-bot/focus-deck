import { Localized } from '../state/language';
import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Clock3,
  Pencil,
  Plus,
  Radar,
  RefreshCw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { deckStore, useDeck } from '../state/store';
import { isAlive, type Cadence, type RadarEvent, type RadarItem, type WatchStatus } from '../types';
import { CADENCE_META, WATCH_STATUS_META } from '../lib/meta';
import { isValidHttpUrl, normalizeUrl, domainOf } from '../lib/domain';
import { openExternal } from '../lib/storage';
import { formatDateTime, timeAgo } from '../lib/time';
import { ConfirmDialog, EmptyState, Field, Modal, Monogram, Switch, cn } from '../components/ui';

const WATCH_DEFAULT = {
  url: '',
  title: '',
  cadence: 'daily' as Cadence,
  status: 'watching' as WatchStatus,
  note: '',
};

function EventIcon({ kind }: { kind: RadarEvent['kind'] }) {
  if (kind === 'changed') return <Sparkles size={14} />;
  if (kind === 'error') return <AlertTriangle size={14} />;
  if (kind === 'note') return <Pencil size={14} />;
  return <CheckCircle2 size={14} />;
}

export function RadarPage() {
  const snap = useDeck();
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(WATCH_DEFAULT);
  const [toDelete, setToDelete] = useState<RadarItem | null>(null);

  const watches = useMemo(
    () =>
      Object.values(snap.doc.watches)
        .filter(isAlive)
        .sort((a, b) => {
          const order: Record<WatchStatus, number> = { watching: 0, planned: 1, paused: 2 };
          return order[a.status] - order[b.status] || b.updatedAt - a.updatedAt;
        }),
    [snap.doc.watches],
  );
  const events = useMemo(
    () => Object.values(snap.doc.radarEvents).filter(isAlive).sort((a, b) => b.at - a.at).slice(0, 30),
    [snap.doc.radarEvents],
  );
  const auto = snap.doc.settings.radarAuto;
  const watchingCount = watches.filter((w) => w.status === 'watching').length;
  const checking = snap.checkingWatchIds;

  const openNew = () => {
    setEditingId(null);
    setForm(WATCH_DEFAULT);
    setOpen(true);
  };

  const openEdit = (w: RadarItem) => {
    setEditingId(w.id);
    setForm({ url: w.url, title: w.title, cadence: w.cadence, status: w.status, note: w.note });
    setOpen(true);
  };

  const save = () => {
    const url = normalizeUrl(form.url);
    if (!isValidHttpUrl(url)) {
      deckStore.toast('Добавьте корректную ссылку: https://…', 'warn');
      return;
    }
    const saved = deckStore.saveWatch(
      { url, title: form.title, cadence: form.cadence, status: form.status, note: form.note },
      editingId || undefined,
    );
    if (saved) setOpen(false);
  };

  return (
    <div className="page radar-page">
      <section className="card radar-hero">
        <div className="radar-hero-copy">
          <div className="eyebrow"><Radar size={13} /> <Localized text={"Радар изменений · v0.1"} /></div>
          <h2><Localized text={"Замечать, когда страница действительно изменилась"} /></h2>
          <p>
            Радар сохраняет текстовый отпечаток страницы и сравнивает его при следующей проверке. Пока он работает,
            когда приложение открыто, а проверки можно запускать вручную. Фоновый краулер и мгновенные уведомления — следующий шаг.
          </p>
          <div className="radar-hero-meta">
            <span className="radar-status-pill"><span className="status-dot" /> {watchingCount} <Localized text={"под наблюдением"} /></span>
            <label className="inline-switch">
              <Switch checked={auto} onChange={(next) => deckStore.updateSettings({ radarAuto: next })} label="Автопроверка при открытом приложении" tone="amber" />
              <span><Localized text={"Автопроверка при открытом приложении"} /></span>
            </label>
          </div>
        </div>
        <div className="radar-art" aria-hidden="true">
          <span className="radar-ring radar-ring-1" />
          <span className="radar-ring radar-ring-2" />
          <span className="radar-ring radar-ring-3" />
          <span className="radar-sweep" />
          <span className="radar-blip radar-blip-1" />
          <span className="radar-blip radar-blip-2" />
          <span className="radar-core"><Radar size={18} /></span>
        </div>
      </section>

      <div className="section-head">
        <div>
          <div className="eyebrow"><Localized text={"Наблюдения"} /></div>
          <h2 className="section-title"><Localized text={"Страницы под присмотром"} /></h2>
        </div>
        <button type="button" className="btn btn-primary" onClick={openNew}><Plus size={17} /> <Localized text={"Добавить наблюдение"} /></button>
      </div>

      <div className="radar-grid">
        <div className="watch-list">
          {watches.length === 0 ? (
            <div className="card">
              <EmptyState
                icon={<Radar size={24} />}
                title="Радар пока никого не отслеживает"
                text="Добавьте страницу, которую хочется держать в поле зрения: каталог, блог, changelog или авторскую рассылку."
                action={<button type="button" className="btn btn-primary" onClick={openNew}><Plus size={16} /> <Localized text={"Добавить наблюдение"} /></button>}
              />
            </div>
          ) : (
            watches.map((w) => {
              const isChecking = checking.includes(w.id);
              return (
                <article key={w.id} className={cn('card watch-card', `watch-${w.status}`)}>
                  <div className="watch-head">
                    <Monogram domain={domainOf(w.url)} size="md" />
                    <div className="watch-title">
                      <h3>{w.title}</h3>
                      <span>{domainOf(w.url)} · {CADENCE_META[w.cadence].label}</span>
                    </div>
                    <span className={cn('watch-status-chip', `watch-chip-${w.status}`)}>
                      <span className="status-dot" /> {WATCH_STATUS_META[w.status].label}
                    </span>
                  </div>

                  {w.note && <p className="watch-note">{w.note}</p>}

                  <div className="watch-stats">
                    <div><span><Localized text={"Проверок"} /></span><strong>{w.checkCount || 0}</strong></div>
                    <div><span><Localized text={"Изменений"} /></span><strong className={w.changeCount ? 'is-amber' : ''}>{w.changeCount || 0}</strong></div>
                    <div><span><Localized text={"Последняя проверка"} /></span><strong>{w.lastCheckedAt ? timeAgo(w.lastCheckedAt, snap.now) : 'ещё не было'}</strong></div>
                  </div>

                  {w.lastExcerpt && (
                    <div className="watch-excerpt">
                      <div className="eyebrow"><Localized text={"Последний снимок"} /> {w.lastChangedAt ? `· изменение ${timeAgo(w.lastChangedAt, snap.now)}` : ''}</div>
                      <p>{w.lastExcerpt}…</p>
                    </div>
                  )}
                  {w.lastError && (
                    <div className="watch-error"><AlertTriangle size={14} /> {w.lastError}</div>
                  )}

                  <div className="watch-actions">
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => void deckStore.checkWatch(w.id, true)} disabled={isChecking}>
                      <RefreshCw size={14} className={cn(isChecking && 'spin')} />
                      {isChecking ? 'Проверяем…' : w.lastHash ? 'Проверить сейчас' : 'Зафиксировать снимок'}
                    </button>
                    <select
                      className="select-compact"
                      value={w.status}
                      onChange={(e) => deckStore.setWatchStatus(w.id, e.target.value as WatchStatus)}
                      aria-label={`Статус наблюдения «${w.title}»`}
                    >
                      {(Object.keys(WATCH_STATUS_META) as WatchStatus[]).map((s) => (
                        <option key={s} value={s}>{WATCH_STATUS_META[s].label}</option>
                      ))}
                    </select>
                    <span className="watch-actions-spacer" />
                    <button type="button" className="icon-btn icon-btn-sm" onClick={() => void openExternal(w.url)} title="Открыть страницу" aria-label="Открыть страницу"><ArrowUpRight size={15} /></button>
                    <button type="button" className="icon-btn icon-btn-sm" onClick={() => openEdit(w)} title="Редактировать" aria-label="Редактировать наблюдение"><Pencil size={14} /></button>
                    <button type="button" className="icon-btn icon-btn-sm icon-btn-danger" onClick={() => setToDelete(w)} title="Удалить" aria-label="Удалить наблюдение"><Trash2 size={14} /></button>
                  </div>
                </article>
              );
            })
          )}
        </div>

        <aside className="card radar-journal" aria-label="Журнал радара">
          <div className="card-head">
            <div>
              <div className="eyebrow"><Localized text={"Журнал радара"} /></div>
              <h2 className="card-title"><Localized text={"Хроника изменений"} /></h2>
            </div>
            <span className="journal-count">{events.length}</span>
          </div>
          {events.length === 0 ? (
            <div className="journal-empty">
              <Clock3 size={20} />
              <p>Здесь появятся снимки и найденные изменения. Зафиксируйте первый снимок у любого наблюдения.</p>
            </div>
          ) : (
            <ol className="journal-list">
              {events.map((e) => (
                <li key={e.id} className={cn('journal-item', `journal-${e.kind}`)}>
                  <span className="journal-icon"><EventIcon kind={e.kind} /></span>
                  <div className="journal-body">
                    <strong>{e.title}</strong>
                    <span>{e.summary}</span>
                    <time title={formatDateTime(e.at)}>{timeAgo(e.at, snap.now)}</time>
                  </div>
                </li>
              ))}
            </ol>
          )}
          <div className="journal-foot">
            Проверка сравнивает нормализованный текст страницы по SHA-256. Если сайт отдаёт капчу или закрывает доступ, ошибка появится в карточке наблюдения.
          </div>
        </aside>
      </div>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={editingId ? 'Редактировать наблюдение' : 'Новое наблюдение'}
        eyebrow="Радар изменений"
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}><Localized text={"Отмена"} /></button>
            <button type="button" className="btn btn-primary" onClick={save} disabled={!form.url.trim()}>{editingId ? 'Сохранить' : 'Добавить в радар'}</button>
          </>
        }
      >
        <div className="form-grid">
          <Field label="Страница" className="span-2">
            <input value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} placeholder="https://example.com/changelog" inputMode="url" data-autofocus />
          </Field>
          <Field label="Название" hint="Если пусто — возьмём из адреса" className="span-2">
            <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Например: Блог студии — новые статьи" maxLength={120} />
          </Field>
          <Field label="Частота проверки">
            <select value={form.cadence} onChange={(e) => setForm({ ...form, cadence: e.target.value as Cadence })}>
              {(Object.keys(CADENCE_META) as Cadence[]).map((c) => <option key={c} value={c}>{CADENCE_META[c].label}</option>)}
            </select>
          </Field>
          <Field label="Статус">
            <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as WatchStatus })}>
              {(Object.keys(WATCH_STATUS_META) as WatchStatus[]).map((s) => <option key={s} value={s}>{WATCH_STATUS_META[s].label}</option>)}
            </select>
          </Field>
          <Field label="Что именно отслеживаем" hint="Заметка для себя: на что смотреть при изменении" className="span-2">
            <textarea value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="Например: появление новых книг в каталоге или свежих выпусков" rows={3} maxLength={400} />
          </Field>
        </div>
      </Modal>

      <ConfirmDialog
        open={!!toDelete}
        title="Удалить наблюдение?"
        message={<>Радар перестанет следить за «{toDelete?.title}<Localized text={"». История изменений в журнале останется."} /></>}
        confirmLabel="Удалить"
        danger
        onClose={() => setToDelete(null)}
        onConfirm={() => {
          if (toDelete) deckStore.deleteWatch(toDelete.id);
          setToDelete(null);
        }}
      />
    </div>
  );
}
