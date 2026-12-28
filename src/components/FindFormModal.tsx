import { Localized } from '../state/language';
import { useEffect, useState } from 'react';
import { Check, Link2 } from 'lucide-react';
import { deckStore, useDeck } from '../state/store';
import { isAlive } from '../types';
import { TOPICS } from '../lib/meta';
import { isValidHttpUrl, normalizeUrl } from '../lib/domain';
import { Field, Modal, Monogram, cn } from './ui';

export interface FindPrefill {
  url?: string;
  title?: string;
  comment?: string;
  topic?: string;
  tags?: string[];
  related?: string[];
}

interface FindFormModalProps {
  open: boolean;
  onClose: () => void;
  findId?: string | null;
  prefill?: FindPrefill;
}

export function FindFormModal({ open, onClose, findId, prefill }: FindFormModalProps) {
  const snap = useDeck();
  const finds = Object.values(snap.doc.finds)
    .filter(isAlive)
    .sort((a, b) => a.title.localeCompare(b.title, 'ru'));
  const existing = findId ? snap.doc.finds[findId] : undefined;
  const [form, setForm] = useState({
    url: '',
    title: '',
    comment: '',
    topic: 'Дизайн',
    tags: '',
    related: [] as string[],
  });

  useEffect(() => {
    if (!open) return;
    if (existing && isAlive(existing)) {
      setForm({
        url: existing.url,
        title: existing.title,
        comment: existing.comment,
        topic: existing.topic,
        tags: existing.tags.join(', '),
        related: existing.related || [],
      });
    } else {
      setForm({
        url: prefill?.url || '',
        title: prefill?.title || '',
        comment: prefill?.comment || '',
        topic: prefill?.topic && prefill.topic !== 'Другое' ? prefill.topic : 'Дизайн',
        tags: (prefill?.tags || []).join(', '),
        related: prefill?.related || [],
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, findId]);

  const toggleRelated = (id: string) => {
    setForm((prev) => ({
      ...prev,
      related: prev.related.includes(id) ? prev.related.filter((r) => r !== id) : [...prev.related, id],
    }));
  };

  const save = () => {
    const url = normalizeUrl(form.url);
    if (!isValidHttpUrl(url)) {
      deckStore.toast('Добавьте корректную ссылку: https://…', 'warn');
      return;
    }
    const tags = form.tags.split(',').map((t) => t.trim()).filter(Boolean);
    const saved = deckStore.saveFind(
      {
        url,
        title: form.title,
        comment: form.comment,
        tags,
        related: form.related,
        topic: form.topic,
      },
      findId || undefined,
    );
    if (saved) onClose();
  };

  const candidates = finds.filter((f) => f.id !== findId);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={findId ? 'Редактировать находку' : 'Новая находка'}
      eyebrow="Архив находок"
      size="lg"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}><Localized text={"Отмена"} /></button>
          <button type="button" className="btn btn-amber" onClick={save} disabled={!form.url.trim()}>
            {findId ? 'Сохранить' : 'Добавить в архив'}
          </button>
        </>
      }
    >
      <div className="form-grid">
        <Field label="Ссылка" className="span-2">
          <input
            value={form.url}
            onChange={(e) => setForm({ ...form, url: e.target.value })}
            placeholder="https://example.com/article"
            inputMode="url"
            data-autofocus
          />
        </Field>
        <Field label="Название" hint="Если оставить пустым — возьмём из ссылки" className="span-2">
          <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Короткое имя находки" maxLength={120} />
        </Field>
        <Field label="Короткий комментарий" hint="Зачем эта находка и что в ней цепляет" className="span-2">
          <textarea
            value={form.comment}
            onChange={(e) => setForm({ ...form, comment: e.target.value })}
            placeholder="Одно-два предложения своими словами…"
            rows={3}
            maxLength={320}
          />
          <span className="char-count">{form.comment.length} / 320</span>
        </Field>
        <Field label="Тема">
          <select value={form.topic} onChange={(e) => setForm({ ...form, topic: e.target.value })}>
            {TOPICS.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </Field>
        <Field label="Теги" hint="Через запятую: чтение, архив">
          <input value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })} placeholder="дизайн, чтение" />
        </Field>
        <div className="field span-2">
          <span className="field-label"><Localized text={"Связи с другими находками"} /> <span className="field-counter">{form.related.length} <Localized text={"выбрано"} /></span></span>
          {candidates.length === 0 ? (
            <p className="field-hint"><Localized text={"Пока это первая находка — связи появятся, когда добавятся другие."} /></p>
          ) : (
            <div className="related-picker">
              {candidates.map((f) => {
                const selected = form.related.includes(f.id);
                return (
                  <button
                    key={f.id}
                    type="button"
                    className={cn('related-option', selected && 'is-selected')}
                    onClick={() => toggleRelated(f.id)}
                    aria-pressed={selected}
                  >
                    <Monogram domain={f.domain} size="sm" />
                    <span className="related-option-text">
                      <strong>{f.title}</strong>
                      <span>{f.domain}</span>
                    </span>
                    <span className="related-check">{selected ? <Check size={13} /> : <Link2 size={13} />}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
