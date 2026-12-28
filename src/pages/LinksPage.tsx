import { Localized } from '../state/language';
import { useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Download,
  ExternalLink,
  Globe,
  Link2,
  Lock,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { deckStore, useDeck } from '../state/store';
import { isAlive, type LinkItem, type LinkStatus } from '../types';
import { LINK_STATUS_META, LINK_STATUS_ORDER, TOPICS } from '../lib/meta';
import { domainOf, isValidHttpUrl, normalizeUrl } from '../lib/domain';
import { parseBookmarksHtml } from '../lib/bookmarks';
import { timeAgo } from '../lib/time';
import { ConfirmDialog, EmptyState, Field, Modal, Monogram, ProgressBar, Tags, cn } from '../components/ui';
import { FindFormModal, type FindPrefill } from '../components/FindFormModal';

const DEFAULT_FORM = {
  url: '',
  title: '',
  status: 'queued' as LinkStatus,
  topic: 'Другое',
  tags: '',
  progress: 0,
  notes: '',
};

const LOCK_HINT = 'Замок правки закрыт — откройте его в верхней панели, чтобы изменять';

export function LinksPage() {
  const snap = useDeck();
  const locked = snap.editLocked;
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | LinkStatus>('all');
  const [topicFilter, setTopicFilter] = useState('all');
  const [sort, setSort] = useState<'updated' | 'progress' | 'title'>('updated');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(DEFAULT_FORM);
  const [urlError, setUrlError] = useState(false);
  const [toDelete, setToDelete] = useState<LinkItem | null>(null);
  const [findPrefill, setFindPrefill] = useState<FindPrefill | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const bookmarkInputRef = useRef<HTMLInputElement>(null);

  const importBookmarksFile = async (file: File) => {
    setImporting(true);
    try {
      if (file.size > 25 * 1024 * 1024) {
        deckStore.toast('Файл закладок слишком большой (больше 25 МБ)', 'warn');
        return;
      }
      const text = await file.text();
      const parsed = parseBookmarksHtml(text);
      if (parsed.bookmarks.length === 0) {
        deckStore.toast('В файле не найдено http(s)-закладок. Нужен HTML-экспорт закладок из браузера', 'warn');
        return;
      }
      const { skipped } = deckStore.importBookmarks(parsed.bookmarks);
      const parts: string[] = [];
      if (skipped > 0) parts.push(`пропущено дублей и невалидных: ${skipped}`);
      if (parsed.truncated) parts.push('файл очень большой — импортированы первые 5000');
      if (parts.length > 0) deckStore.toast(parts.join(' · '), 'info');
    } catch {
      deckStore.toast('Не удалось прочитать файл закладок', 'warn');
    } finally {
      setImporting(false);
    }
  };

  const all = useMemo(
    () => Object.values(snap.doc.links).filter(isAlive).sort((a, b) => b.updatedAt - a.updatedAt),
    [snap.doc.links],
  );
  const counts = useMemo(() => {
    const base: Record<string, number> = { all: all.length, queued: 0, active: 0, paused: 0, done: 0 };
    for (const l of all) base[l.status] = (base[l.status] || 0) + 1;
    return base;
  }, [all]);
  const topics = useMemo(() => {
    const set = new Set<string>(all.map((l) => l.topic));
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'ru'));
  }, [all]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = all.filter((l) => {
      if (statusFilter !== 'all' && l.status !== statusFilter) return false;
      if (topicFilter !== 'all' && l.topic !== topicFilter) return false;
      if (!q) return true;
      const haystack = `${l.title} ${l.domain} ${l.notes} ${l.tags.join(' ')} ${l.topic}`.toLowerCase();
      return haystack.includes(q);
    });
    if (sort === 'progress') list = [...list].sort((a, b) => b.progress - a.progress);
    else if (sort === 'title') list = [...list].sort((a, b) => a.title.localeCompare(b.title, 'ru'));
    return list;
  }, [all, search, statusFilter, topicFilter, sort]);

  const activeCount = counts.active || 0;
  const totalProgress = all.length ? Math.round(all.reduce((sum, l) => sum + l.progress, 0) / all.length) : 0;

  const openNew = () => {
    setEditingId(null);
    setForm(DEFAULT_FORM);
    setUrlError(false);
    setModalOpen(true);
  };

  const openEdit = (link: LinkItem) => {
    setEditingId(link.id);
    setForm({
      url: link.url,
      title: link.title,
      status: link.status,
      topic: link.topic || 'Другое',
      tags: link.tags.join(', '),
      progress: link.progress,
      notes: link.notes,
    });
    setUrlError(false);
    setModalOpen(true);
  };

  const saveLink = () => {
    const url = normalizeUrl(form.url);
    if (!isValidHttpUrl(url)) {
      setUrlError(true);
      deckStore.toast('Добавьте корректную ссылку: https://…', 'warn');
      return;
    }
    const tags = form.tags.split(',').map((t) => t.trim()).filter(Boolean);
    if (editingId) {
      const saved = deckStore.updateLink(
        editingId,
        {
          url,
          title: form.title,
          status: form.status,
          topic: form.topic,
          tags,
          progress: Number(form.progress),
          notes: form.notes,
        },
        { toast: 'Ссылка обновлена' },
      );
      // A closed edit lock (or a rejected URL) keeps the form open so nothing is lost.
      if (saved) setModalOpen(false);
    } else {
      const id = deckStore.addLink({
        url,
        title: form.title,
        status: form.status,
        topic: form.topic,
        tags,
        progress: Number(form.progress),
        notes: form.notes,
      });
      if (id) setModalOpen(false);
    }
  };

  const openFindFromLink = (link: LinkItem) => {
    setFindPrefill({
      url: link.url,
      title: link.title,
      topic: link.topic,
      tags: link.tags.slice(0, 2),
    });
    setFindOpen(true);
  };

  const resetFilters = () => {
    setSearch('');
    setStatusFilter('all');
    setTopicFilter('all');
  };

  const hasFilters = !!search || statusFilter !== 'all' || topicFilter !== 'all';

  return (
    <div className="page links-page">
      <section className="card toolbar-card">
        <div className="toolbar-top">
          <div className="search-box">
            <Search size={16} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Поиск по названию, домену, заметкам, тегам…"
              aria-label="Поиск по ссылкам"
            />
            {search && (
              <button type="button" className="search-clear" onClick={() => setSearch('')} aria-label="Очистить поиск">
                <X size={14} />
              </button>
            )}
          </div>
          <div className="toolbar-actions">
            <select className="select-compact" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label="Сортировка">
              <option value="updated"><Localized text={"Сначала обновлённые"} /></option>
              <option value="progress"><Localized text={"По прогрессу"} /></option>
              <option value="title"><Localized text={"По названию"} /></option>
            </select>
            <input
              ref={bookmarkInputRef}
              type="file"
              accept=".html,.htm,text/html"
              className="bookmark-import-input"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void importBookmarksFile(file);
              }}
            />
            <button
              type="button"
              className="btn btn-ghost bookmark-import-btn"
              onClick={() => bookmarkInputRef.current?.click()}
              disabled={importing || locked}
              title={locked ? LOCK_HINT : 'Импортировать закладки из HTML-файла (Chrome, Edge, Яндекс Браузер, Firefox, Safari)'}
            >
              <Upload size={15} /> {importing ? 'Читаем…' : 'Импорт закладок'}
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => void deckStore.exportCsv()} title="Экспортировать ссылки в CSV">
              <Download size={15} /> CSV
            </button>
            <button type="button" className="btn btn-primary" onClick={openNew} disabled={locked} title={locked ? LOCK_HINT : undefined}>
              {locked ? <Lock size={16} /> : <Plus size={17} />} <Localized text={"Добавить ссылку"} />
            </button>
          </div>
        </div>

        <div className="filter-row">
          <div className="filter-tabs" role="tablist" aria-label="Фильтр по статусу">
            {(['all', ...LINK_STATUS_ORDER] as const).map((id) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={statusFilter === id}
                className={cn('filter-tab', statusFilter === id && 'is-active', id !== 'all' && `filter-${id}`)}
                onClick={() => setStatusFilter(id)}
              >
                {id === 'all' ? 'Все' : LINK_STATUS_META[id].label}
                <span>{counts[id] ?? 0}</span>
              </button>
            ))}
          </div>
          <div className="filter-topic">
            <span className="filter-label"><Localized text={"Тема"} /></span>
            <select value={topicFilter} onChange={(e) => setTopicFilter(e.target.value)} aria-label="Фильтр по теме">
              <option value="all"><Localized text={"Все темы"} /></option>
              {topics.map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
          </div>
        </div>
      </section>

      <div className="list-summary">
        <span>
          <Localized text={"Показано"} /> <strong>{filtered.length}</strong> <Localized text={"из"} /> {all.length} <Localized text={"· в работе"} /> {activeCount} <Localized text={"· средний прогресс"} /> {totalProgress}%
        </span>
        {hasFilters && (
          <button type="button" className="link-btn" onClick={resetFilters}>
            <Localized text={"Сбросить фильтры"} /> <X size={13} />
          </button>
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={<Link2 size={24} />}
            title={all.length === 0 ? 'В трекере пока пусто' : 'Ничего не нашлось'}
            text={all.length === 0 ? 'Добавьте первую ссылку: статус, теги и заметки помогут вернуться к ней в нужный момент.' : 'Попробуйте изменить запрос или сбросить фильтры.'}
            action={
              all.length === 0 ? (
                <button type="button" className="btn btn-primary" onClick={openNew} disabled={locked} title={locked ? LOCK_HINT : undefined}><Plus size={16} /> <Localized text={"Добавить ссылку"} /></button>
              ) : (
                <button type="button" className="btn btn-ghost" onClick={resetFilters}><Localized text={"Сбросить фильтры"} /></button>
              )
            }
          />
        </div>
      ) : (
        <div className="link-list">
          {filtered.map((link) => (
            <article key={link.id} className={cn('card link-row', `row-${link.status}`)}>
              <Monogram domain={link.domain} size="lg" />
              <div className="link-main">
                <div className="link-title-row">
                  <button type="button" className="link-title" onClick={() => openEdit(link)}>{link.title}</button>
                  {(link.openCount || 0) > 0 && (
                    <span className="link-opens" title="Открытий из Focus Deck">
                      <ArrowUpRight size={12} /> {link.openCount}
                    </span>
                  )}
                </div>
                <div className="link-domain">
                  <span>{link.domain}</span>
                  <i>·</i>
                  <span>{link.topic}</span>
                  <i>·</i>
                  <span>{timeAgo(link.updatedAt, snap.now)}</span>
                  {link.lastOpenedAt && (
                    <>
                      <i>·</i>
                      <span><Localized text={"открыта"} /> {timeAgo(link.lastOpenedAt, snap.now)}</span>
                    </>
                  )}
                </div>
                {link.notes && <p className="link-notes">{link.notes}</p>}
                {link.tags.length > 0 && <Tags tags={link.tags} onTagClick={(tag) => setSearch(tag)} />}
              </div>
              <div className="link-progress-col">
                <div className="link-progress-head">
                  <span><Localized text={"Прогресс"} /></span>
                  <strong>{link.progress}%</strong>
                </div>
                <ProgressBar value={link.progress} tone={link.status === 'done' ? 'amber' : link.status === 'paused' ? 'coral' : 'emerald'} height={6} />
                <div className="status-select-wrap">
                  <span className={cn('status-dot-sm', `dot-${link.status}`)} />
                  <select
                    className={cn('status-select', `status-${link.status}`)}
                    value={link.status}
                    onChange={(e) => deckStore.updateLink(link.id, { status: e.target.value as LinkStatus })}
                    aria-label={`Статус ссылки «${link.title}»`}
                    disabled={locked}
                    title={locked ? LOCK_HINT : undefined}
                  >
                    {LINK_STATUS_ORDER.map((s) => (
                      <option key={s} value={s}>{LINK_STATUS_META[s].label}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="link-actions">
                <button type="button" className="icon-btn" onClick={() => deckStore.openLink(link.id)} title="Открыть ссылку в системном браузере" aria-label="Открыть ссылку">
                  <ExternalLink size={16} />
                </button>
                <button
                  type="button"
                  className="icon-btn link-browser-btn"
                  onClick={() => deckStore.openBrowser(link.url)}
                  title="Открыть во встроенном браузере"
                  aria-label={`Открыть «${link.title}» во встроенном браузере`}
                >
                  <Globe size={16} />
                </button>
                <button type="button" className="icon-btn icon-btn-amber link-find-btn" onClick={() => openFindFromLink(link)} disabled={locked} title={locked ? LOCK_HINT : 'Сохранить как находку'} aria-label="Сохранить как находку">
                  <Sparkles size={16} />
                </button>
                <button type="button" className="icon-btn link-edit-btn" onClick={() => openEdit(link)} disabled={locked} title={locked ? LOCK_HINT : 'Редактировать'} aria-label="Редактировать ссылку">
                  <Pencil size={16} />
                </button>
                <button type="button" className="icon-btn icon-btn-danger link-delete-btn" onClick={() => setToDelete(link)} disabled={locked} title={locked ? LOCK_HINT : 'Удалить'} aria-label="Удалить ссылку">
                  <Trash2 size={16} />
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingId ? 'Редактировать ссылку' : 'Новая ссылка'}
        eyebrow="Трекер ссылок"
        size="lg"
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setModalOpen(false)}><Localized text={"Отмена"} /></button>
            <button type="button" className="btn btn-primary" onClick={saveLink}>
              {editingId ? 'Сохранить' : 'Добавить ссылку'}
            </button>
          </>
        }
      >
        <div className="form-grid">
          <Field label="Ссылка" className={cn('span-2', urlError && 'has-error')}>
            <input
              value={form.url}
              onChange={(e) => { setForm({ ...form, url: e.target.value }); setUrlError(false); }}
              placeholder="https://example.com/interesting-page"
              inputMode="url"
              data-autofocus
              aria-invalid={urlError}
            />
          </Field>
          <Field label="Название" hint="Если пусто — возьмём из адреса" className="span-2">
            <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="О чём эта ссылка?" maxLength={140} />
          </Field>
          <Field label="Статус">
            <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as LinkStatus })}>
              {LINK_STATUS_ORDER.map((s) => <option key={s} value={s}>{LINK_STATUS_META[s].label}</option>)}
            </select>
          </Field>
          <Field label="Тема" hint="Используется в аналитике внимания">
            <select value={form.topic} onChange={(e) => setForm({ ...form, topic: e.target.value })}>
              {Array.from(new Set([form.topic, ...TOPICS])).filter(Boolean).map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </Field>
          <Field label="Теги" hint="Через запятую: продукт, процесс" className="span-2">
            <input value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })} placeholder="чтение, архив, идеи" />
          </Field>
          <div className="field span-2">
            <div className="range-label">
              <span className="field-label"><Localized text={"Прогресс изучения"} /></span>
              <span className="range-value">{form.progress}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={form.progress}
              onChange={(e) => setForm({ ...form, progress: Number(e.target.value) })}
              style={{ '--val': `${form.progress}%` } as React.CSSProperties}
              aria-label="Прогресс изучения"
            />
            <div className="range-ticks" aria-hidden="true"><span>0</span><span>25</span><span>50</span><span>75</span><span>100</span></div>
          </div>
          <Field label="Заметки" hint="Что уже понятно, что вернуться проверить" className="span-2">
            <textarea
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              placeholder="Ключевые мысли, цитаты, следующий шаг…"
              rows={4}
              maxLength={1200}
            />
          </Field>
        </div>
      </Modal>

      <FindFormModal
        open={findOpen}
        onClose={() => setFindOpen(false)}
        prefill={findPrefill || undefined}
      />

      <ConfirmDialog
        open={!!toDelete}
        title="Удалить ссылку?"
        message={<>Ссылка «{toDelete?.title}<Localized text={"» исчезнет из трекера. История фокус-сессий и аналитика по домену сохранятся."} /></>}
        confirmLabel="Удалить"
        danger
        onClose={() => setToDelete(null)}
        onConfirm={() => {
          if (toDelete) deckStore.deleteLink(toDelete.id);
          setToDelete(null);
        }}
      />
    </div>
  );
}

// keep domainOf imported for bundle consistency of form helpers
void domainOf;
