import { Localized } from '../state/language';
import { useState } from 'react';
import { Check, Crosshair, Pencil, Plus, Trash2 } from 'lucide-react';
import { deckStore, useDeck } from '../state/store';
import { isAlive, type PlanItem } from '../types';
import { ConfirmDialog, Field, Modal, ProgressBar, cn } from './ui';

export function FocusPlanCard() {
  const snap = useDeck();
  const { doc, activePlanId } = snap;
  const plans = Object.values(doc.plan)
    .filter(isAlive)
    .sort((a, b) => Number(a.done) - Number(b.done) || a.createdAt - b.createdAt);
  const links = Object.values(doc.links)
    .filter(isAlive)
    .sort((a, b) => a.title.localeCompare(b.title, 'ru'));
  const doneCount = plans.filter((p) => p.done).length;
  const share = plans.length ? (doneCount / plans.length) * 100 : 0;

  const [quickTitle, setQuickTitle] = useState('');
  const [editing, setEditing] = useState<PlanItem | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({ title: '', pomodoros: 1, linkId: '' });
  const [toDelete, setToDelete] = useState<PlanItem | null>(null);

  const quickAdd = () => {
    const title = quickTitle.trim();
    if (!title) return;
    deckStore.savePlanItem({ title, pomodoros: 1 });
    setQuickTitle('');
  };

  const openEdit = (item: PlanItem) => {
    setEditing(item);
    setForm({ title: item.title, pomodoros: item.pomodoros, linkId: item.linkId || '' });
    setModalOpen(true);
  };

  const saveEdit = () => {
    if (!editing) return;
    const title = form.title.trim();
    if (!title) return;
    deckStore.savePlanItem({ title, pomodoros: Number(form.pomodoros) || 1, linkId: form.linkId || null }, editing.id);
    setModalOpen(false);
    setEditing(null);
  };

  return (
    <section className="card plan-card" aria-label="План фокуса">
      <div className="card-head">
        <div>
          <div className="eyebrow"><Localized text={"План фокуса"} /></div>
          <h2 className="card-title"><Localized text={"На сегодня"} /></h2>
        </div>
        <div className="plan-count">
          <strong>{doneCount}</strong>
          <span>/ {plans.length} <Localized text={"задач"} /></span>
        </div>
      </div>

      <ProgressBar value={share} tone={share >= 100 ? 'amber' : 'emerald'} height={5} />

      {plans.length === 0 ? (
        <div className="plan-empty">
          <p><Localized text={"План пуст. Добавьте первое намерение на сегодня — таймер подхватит его автоматически."} /></p>
        </div>
      ) : (
        <ul className="plan-list">
          {plans.map((item) => {
            const isActive = item.id === activePlanId;
            const link = item.linkId ? doc.links[item.linkId] : undefined;
            const linked = isAlive(link) ? link : undefined;
            return (
              <li key={item.id} className={cn('plan-item', item.done && 'is-done', isActive && 'is-active')}>
                <button
                  type="button"
                  className={cn('plan-check', item.done && 'is-checked')}
                  onClick={() => deckStore.togglePlanDone(item.id)}
                  aria-label={item.done ? 'Вернуть задачу в работу' : 'Отметить задачу выполненной'}
                  aria-pressed={item.done}
                >
                  {item.done && <Check size={13} strokeWidth={3} />}
                </button>
                <button type="button" className="plan-main" onClick={() => deckStore.setActivePlan(isActive ? null : item.id)} title={isActive ? 'Снять с фокуса' : 'Сделать текущей задачей'}>
                  <span className="plan-title">{item.title}</span>
                  <span className="plan-meta">
                    <span className={cn('plan-pomos', item.donePomodoros >= item.pomodoros && 'is-full')}>
                      {Math.min(item.donePomodoros, item.pomodoros)} / {item.pomodoros} <Localized text={"помодоро"} />
                    </span>
                    {linked && <span className="plan-link">· {linked.domain}</span>}
                  </span>
                </button>
                <div className="plan-actions">
                  {isActive && !item.done && (
                    <span className="plan-focus-tag">
                      <Crosshair size={12} /> <Localized text={"в фокусе"} />
                    </span>
                  )}
                  <button type="button" className="icon-btn icon-btn-sm" onClick={() => openEdit(item)} aria-label="Редактировать задачу" title="Редактировать">
                    <Pencil size={14} />
                  </button>
                  <button type="button" className="icon-btn icon-btn-sm icon-btn-danger" onClick={() => setToDelete(item)} aria-label="Удалить задачу" title="Удалить">
                    <Trash2 size={14} />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <form
        className="plan-quick-add"
        onSubmit={(e) => {
          e.preventDefault();
          quickAdd();
        }}
      >
        <Plus size={16} />
        <input
          value={quickTitle}
          onChange={(e) => setQuickTitle(e.target.value)}
          placeholder="Добавить задачу на 1 помодоро…"
          aria-label="Быстро добавить задачу"
          maxLength={120}
        />
        <button type="submit" className="btn btn-ghost btn-sm" disabled={!quickTitle.trim()}>
          <Localized text={"Добавить"} />
        </button>
      </form>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Задача фокуса"
        eyebrow="План фокуса"
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setModalOpen(false)}><Localized text={"Отмена"} /></button>
            <button type="button" className="btn btn-primary" onClick={saveEdit} disabled={!form.title.trim()}><Localized text={"Сохранить"} /></button>
          </>
        }
      >
        <div className="form-grid">
          <Field label="Что делаем" className="span-2">
            <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Например: разобрать три сохранённые ссылки" maxLength={140} data-autofocus />
          </Field>
          <Field label="Оценка, помодоро">
            <select value={form.pomodoros} onChange={(e) => setForm({ ...form, pomodoros: Number(e.target.value) })}>
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <option key={n} value={n}>{n} × 25 мин</option>
              ))}
            </select>
          </Field>
          <Field label="Связать со ссылкой" hint="Домен и тема попадут в аналитику внимания">
            <select value={form.linkId} onChange={(e) => setForm({ ...form, linkId: e.target.value })}>
              <option value=""><Localized text={"Без ссылки"} /></option>
              {links.map((l) => (
                <option key={l.id} value={l.id}>{l.title}</option>
              ))}
            </select>
          </Field>
        </div>
      </Modal>

      <ConfirmDialog
        open={!!toDelete}
        title="Удалить задачу?"
        message={<>Задача «{toDelete?.title}<Localized text={"» исчезнет из плана. Завершённые сессии и аналитика сохранятся."} /></>}
        confirmLabel="Удалить"
        danger
        onClose={() => setToDelete(null)}
        onConfirm={() => {
          if (toDelete) deckStore.deletePlanItem(toDelete.id);
          setToDelete(null);
        }}
      />
    </section>
  );
}
