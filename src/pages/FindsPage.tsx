import { Localized } from '../state/language';
import { useMemo, useState, type CSSProperties } from 'react';
import {
  ArrowUpRight,
  ExternalLink,
  Link2,
  Pencil,
  Plus,
  Quote,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { deckStore, useDeck } from '../state/store';
import { isAlive, type FindItem } from '../types';
import { domainColor } from '../lib/meta';
import { openExternal } from '../lib/storage';
import { formatDateShort } from '../lib/time';
import { ConfirmDialog, EmptyState, Modal, Monogram, Tags, cn } from '../components/ui';
import { FindFormModal } from '../components/FindFormModal';

function relatedFinds(find: FindItem, finds: FindItem[]): FindItem[] {
  const own = find.related || [];
  return finds.filter((other) => {
    if (other.id === find.id) return false;
    return own.includes(other.id) || (other.related || []).includes(find.id);
  });
}

export function FindsPage() {
  const snap = useDeck();
  const [search, setSearch] = useState('');
  const [tagFilter, setTagFilter] = useState('all');
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<FindItem | null>(null);

  const all = useMemo(
    () => Object.values(snap.doc.finds).filter(isAlive).sort((a, b) => b.updatedAt - a.updatedAt),
    [snap.doc.finds],
  );

  const allTags = useMemo(() => {
    const map = new Map<string, number>();
    for (const f of all) for (const t of f.tags) map.set(t, (map.get(t) || 0) + 1);
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ru')).map(([tag]) => tag);
  }, [all]);

  const totalConnections = useMemo(() => {
    // Each connection counts once (pair of finds).
    let edges = 0;
    for (const f of all) {
      for (const other of relatedFinds(f, all)) {
        if (f.id < other.id) edges += 1;
      }
    }
    return edges;
  }, [all]);

  const topicsCount = useMemo(() => new Set(all.map((f) => f.topic)).size, [all]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return all.filter((f) => {
      if (tagFilter !== 'all' && !f.tags.includes(tagFilter)) return false;
      if (!q) return true;
      return `${f.title} ${f.domain} ${f.comment} ${f.tags.join(' ')} ${f.topic}`.toLowerCase().includes(q);
    });
  }, [all, search, tagFilter]);

  const openNew = () => {
    setEditingId(null);
    setFormOpen(true);
  };
  const openEdit = (id: string) => {
    setEditingId(id);
    setFormOpen(true);
  };

  const detail = detailId ? snap.doc.finds[detailId] : undefined;
  const detailFind = isAlive(detail) ? detail : undefined;
  const detailRelated = detailFind ? relatedFinds(detailFind, all) : [];

  const hasFilters = !!search || tagFilter !== 'all';
  const reset = () => { setSearch(''); setTagFilter('all'); };

  return (
    <div className="page finds-page">
      <section className="card finds-hero">
        <div className="finds-hero-copy">
          <div className="eyebrow"><Sparkles size={13} /> <Localized text={"Витрина находок"} /></div>
          <h2><Localized text={"Коллекция того, к чему стоит возвращаться"} /></h2>
          <p>
            Не склад ссылок, а витрина с короткими комментариями и связями. Каждая карточка — законченная мысль:
            зачем сохранили и с чем это рифмуется.
          </p>
          <div className="finds-hero-stats">
            <span><strong>{all.length}</strong> {all.length === 1 ? 'находка' : 'находок'}</span>
            <i />
            <span><strong>{totalConnections}</strong> <Localized text={"связей"} /></span>
            <i />
            <span><strong>{topicsCount}</strong> {topicsCount === 1 ? 'тема' : 'тем'}</span>
          </div>
        </div>
        <div className="finds-hero-art" aria-hidden="true">
          <div className="hero-card hero-card-back"><Quote size={22} /></div>
          <div className="hero-card hero-card-mid"><Sparkles size={22} /></div>
          <div className="hero-card hero-card-front">
            <Quote size={26} />
            <span>«Внимание — единственная валюта, которую нельзя одолжить»</span>
          </div>
        </div>
      </section>

      <section className="finds-toolbar">
        <div className="search-box finds-search">
          <Search size={16} />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Искать по находкам, комментариям, тегам…" aria-label="Поиск по архиву находок" />
          {search && (
            <button type="button" className="search-clear" onClick={() => setSearch('')} aria-label="Очистить поиск"><X size={14} /></button>
          )}
        </div>
        <button type="button" className="btn btn-amber" onClick={openNew}>
          <Plus size={17} /> <Localized text={"Добавить находку"} />
        </button>
      </section>

      <div className="tag-filter-row">
        <button type="button" className={cn('filter-chip', tagFilter === 'all' && 'is-active')} onClick={() => setTagFilter('all')}><Localized text={"Все теги"} /></button>
        {allTags.map((tag) => (
          <button key={tag} type="button" className={cn('filter-chip', tagFilter === tag && 'is-active')} onClick={() => setTagFilter(tag)}>#{tag}</button>
        ))}
        {hasFilters && (
          <button type="button" className="link-btn tag-reset" onClick={reset}><Localized text={"Сбросить"} /> <X size={13} /></button>
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={<Sparkles size={24} />}
            title={all.length === 0 ? 'Архив пока пуст' : 'Ничего не нашлось'}
            text={all.length === 0 ? 'Сохраните первую находку: короткий комментарий и связи помогут ей не потеряться.' : 'Попробуйте другой запрос или сбросьте фильтр по тегу.'}
            action={all.length === 0 ? <button type="button" className="btn btn-amber" onClick={openNew}><Plus size={16} /> <Localized text={"Добавить находку"} /></button> : <button type="button" className="btn btn-ghost" onClick={reset}><Localized text={"Сбросить фильтры"} /></button>}
          />
        </div>
      ) : (
        <div className="finds-masonry">
          {filtered.map((find) => {
            const related = relatedFinds(find, all);
            const color = domainColor(find.domain);
            const style = { '--accent-from': color.from, '--accent-to': color.to, '--accent': color.solid } as CSSProperties;
            return (
              <article
                key={find.id}
                className="card find-card"
                style={style}
                onClick={() => setDetailId(find.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setDetailId(find.id); } }}
              >
                <div className="find-card-glow" aria-hidden="true" />
                <div className="find-card-head">
                  <Monogram domain={find.domain} size="md" />
                  <div className="find-card-origin">
                    <strong>{find.title}</strong>
                    <span>{find.domain}</span>
                  </div>
                  <div className="find-card-tools">
                    <button type="button" className="icon-btn icon-btn-sm" onClick={(e) => { e.stopPropagation(); openEdit(find.id); }} aria-label="Редактировать находку" title="Редактировать">
                      <Pencil size={14} />
                    </button>
                    <button type="button" className="icon-btn icon-btn-sm icon-btn-danger" onClick={(e) => { e.stopPropagation(); setToDelete(find); }} aria-label="Удалить находку" title="Удалить">
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>

                <blockquote className="find-comment">
                  <Quote size={18} className="find-quote-mark" />
                  {find.comment || 'Короткий комментарий пока не добавлен.'}
                </blockquote>

                <div className="find-card-tags">
                  <Tags tags={find.tags} onTagClick={(tag) => setTagFilter(tag)} />
                  <span className="find-topic">{find.topic}</span>
                </div>

                <div className="find-card-foot">
                  <div className="find-links">
                    {related.length > 0 ? (
                      <>
                        <span className="related-stack" aria-hidden="true">
                          {related.slice(0, 3).map((r) => <Monogram key={r.id} domain={r.domain} size="sm" />)}
                        </span>
                        <span><Localized text={"Связано с"} /> {related.length}: {related.slice(0, 2).map((r) => r.title).join(', ')}{related.length > 2 ? '…' : ''}</span>
                      </>
                    ) : (
                      <span className="find-no-links"><Link2 size={12} /> <Localized text={"пока без связей"} /></span>
                    )}
                  </div>
                  <button
                    type="button"
                    className="find-open"
                    onClick={(e) => { e.stopPropagation(); void openExternal(find.url); }}
                    aria-label={`Открыть ${find.title}`}
                    title="Открыть ссылку"
                  >
                    <ArrowUpRight size={16} />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <FindFormModal open={formOpen} onClose={() => setFormOpen(false)} findId={editingId} />

      <Modal
        open={!!detailFind}
        onClose={() => setDetailId(null)}
        title={detailFind?.title || ''}
        eyebrow={detailFind ? `${detailFind.domain} · ${detailFind.topic}` : undefined}
        size="lg"
        footer={
          detailFind && (
            <>
              <button type="button" className="btn btn-ghost btn-danger-ghost" onClick={() => { setToDelete(detailFind); }}><Trash2 size={15} /> <Localized text={"Удалить"} /></button>
              <span className="footer-spacer" />
              <button type="button" className="btn btn-ghost" onClick={() => { setDetailId(null); openEdit(detailFind.id); }}><Pencil size={15} /> <Localized text={"Редактировать"} /></button>
              <button type="button" className="btn btn-amber" onClick={() => void openExternal(detailFind.url)}><ExternalLink size={15} /> <Localized text={"Открыть ссылку"} /></button>
            </>
          )
        }
      >
        {detailFind && (
          <div className="find-detail">
            <div className="find-detail-quote">
              <Quote size={20} />
              <p>{detailFind.comment || 'Короткий комментарий пока не добавлен.'}</p>
            </div>
            <div className="find-detail-meta">
              <Monogram domain={detailFind.domain} size="md" />
              <div>
                <strong>{detailFind.title}</strong>
                <a href={detailFind.url} onClick={(e) => { e.preventDefault(); void openExternal(detailFind.url); }}>{detailFind.url}</a>
              </div>
              <span className="find-detail-date"><Localized text={"сохранено"} /> {formatDateShort(detailFind.createdAt)}</span>
            </div>
            <div className="find-detail-tags">
              <Tags tags={detailFind.tags} />
              <span className="find-topic">{detailFind.topic}</span>
            </div>
            <div className="find-detail-related">
              <div className="eyebrow"><Localized text={"Связи ·"} /> {detailRelated.length}</div>
              {detailRelated.length === 0 ? (
                <p className="muted-text">Связей пока нет. Откройте редактирование и отметьте находки, с которыми эта перекликается.</p>
              ) : (
                <div className="find-related-grid">
                  {detailRelated.map((r) => (
                    <button key={r.id} type="button" className="find-related-item" onClick={() => setDetailId(r.id)}>
                      <Monogram domain={r.domain} size="sm" />
                      <span>
                        <strong>{r.title}</strong>
                        <span>{r.comment}</span>
                      </span>
                      <ArrowUpRight size={14} />
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={!!toDelete}
        title="Удалить находку?"
        message={<>Карточка «{toDelete?.title}<Localized text={"» исчезнет из архива, а связи с ней будут убраны из других находок."} /></>}
        confirmLabel="Удалить"
        danger
        onClose={() => setToDelete(null)}
        onConfirm={() => {
          if (toDelete) {
            deckStore.deleteFind(toDelete.id);
            if (detailId === toDelete.id) setDetailId(null);
          }
          setToDelete(null);
        }}
      />
    </div>
  );
}
