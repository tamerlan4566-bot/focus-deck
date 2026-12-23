import { useState } from 'react';
import { ArrowUpRight, Pencil } from 'lucide-react';
import { deckStore, useDeck } from '../state/store';
import { isValidHttpUrl, normalizeUrl, domainOf, monogramOf } from '../lib/domain';
import { openExternal } from '../lib/storage';
import { Field, Modal } from './ui';

export function ExternalAppCard() {
  const snap = useDeck();
  const app = snap.doc.settings.externalApp;
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: app.name, url: app.url });
  const host = domainOf(app.url);

  const openApp = () => {
    if (isValidHttpUrl(app.url)) void openExternal(normalizeUrl(app.url));
    else deckStore.toast('У приложения некорректная ссылка — исправьте в настройках блока', 'warn');
  };

  const startEdit = () => {
    setForm({ name: app.name, url: app.url });
    setOpen(true);
  };

  const save = () => {
    const name = form.name.trim();
    const url = normalizeUrl(form.url);
    if (!name) {
      deckStore.toast('Укажите название приложения', 'warn');
      return;
    }
    if (!isValidHttpUrl(url)) {
      deckStore.toast('Ссылка должна начинаться с https://', 'warn');
      return;
    }
    deckStore.updateSettings({ externalApp: { name, url } });
    setOpen(false);
    deckStore.toast('Внешнее приложение обновлено', 'success');
  };

  return (
    <section className="card external-card" aria-label="Внешнее приложение">
      <div className="card-head">
        <div>
          <div className="eyebrow">Внешнее приложение</div>
          <h2 className="card-title">Быстрый переход</h2>
        </div>
        <button type="button" className="icon-btn icon-btn-sm" onClick={startEdit} aria-label="Изменить внешнее приложение" title="Изменить">
          <Pencil size={14} />
        </button>
      </div>

      <button type="button" className="external-app" onClick={openApp} title={`Открыть ${app.name}`}>
        <span className="external-mono">{monogramOf(app.name)}</span>
        <span className="external-text">
          <strong>{app.name}</strong>
          <span>{host || 'ссылка не задана'}</span>
        </span>
        <span className="external-arrow">
          <ArrowUpRight size={18} />
        </span>
      </button>

      <p className="external-hint">Рабочее окно вне Focus Deck — открывается в системном браузере или приложении.</p>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Внешнее приложение"
        eyebrow="Быстрый переход"
        size="sm"
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>Отмена</button>
            <button type="button" className="btn btn-amber" onClick={save}>Сохранить</button>
          </>
        }
      >
        <div className="form-grid">
          <Field label="Название" className="span-2">
            <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Obsidian, Figma, Linear…" maxLength={60} data-autofocus />
          </Field>
          <Field label="Ссылка" hint="Откроется в браузере по умолчанию" className="span-2">
            <input value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} placeholder="https://obsidian.md" inputMode="url" />
          </Field>
        </div>
      </Modal>
    </section>
  );
}
