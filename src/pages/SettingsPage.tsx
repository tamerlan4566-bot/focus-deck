import { AppearanceSettings } from '../components/AppearanceSettings';
import { Localized } from '../state/language';
import { useRef, useState } from 'react';
import { useLanguage, type Language } from '../state/language';
import {
  ArrowUpRight,
  Code2,
  Database,
  Download,
  FileJson,
  Github,
  HardDrive,
  KeyRound,
  RefreshCw,
  Scale,
  ShieldCheck,
  Smartphone,
  Upload,
  Wifi,
} from 'lucide-react';
import { deckStore, useDeck } from '../state/store';
import { copyText, useUi } from '../state/ui';
import { isAlive } from '../types';
import { openWebWithCode } from '../lib/storage';
import { timeAgo } from '../lib/time';
import {
  CONTRIBUTING_URL,
  ISSUES_URL,
  LICENSE_NAME,
  LICENSE_URL,
  RELEASES_URL,
  SECURITY_URL,
  SOURCE_URL,
  detectOsKind,
  recommendedDownloadId,
} from '../lib/downloads';
import { ConfirmDialog, Switch, cn } from '../components/ui';

const FOCUS_OPTIONS = [15, 20, 25, 30, 45, 50, 60, 90];
const BREAK_OPTIONS = [3, 5, 10, 15, 20];
const LONG_OPTIONS = [10, 15, 20, 25, 30, 45];
const CYCLE_OPTIONS = [2, 3, 4, 5, 6, 8];
const GOAL_OPTIONS = [2, 3, 4, 5, 6, 8, 10, 12, 16];

export function SettingsPage() {
  const { language, setLanguage, t } = useLanguage();
  const snap = useDeck();
  const ui = useUi();
  const settings = snap.doc.settings;
  const info = snap.appInfo;
  const sync = snap.sync;
  const code = snap.workspaceCode;
  const pairLink = `${info.webUrl}#pair=${encodeURIComponent(code)}`;
  const isDesktop = info.platform === 'desktop';
  const preferredDownload = recommendedDownloadId(isDesktop ? info.osKind : detectOsKind());
  const [confirmNew, setConfirmNew] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const linksCount = Object.values(snap.doc.links).filter(isAlive).length;
  const findsCount = Object.values(snap.doc.finds).filter(isAlive).length;
  const sessionsCount = Object.values(snap.doc.sessions).filter(isAlive).length;

  const statusLabel =
    sync.status === 'synced'
      ? 'Синхронизировано'
      : sync.status === 'syncing'
        ? 'Синхронизация…'
        : sync.status === 'connecting'
          ? 'Подключение…'
          : sync.status === 'offline'
            ? 'Офлайн · изменения ждут'
            : 'Ошибка синхронизации';

  const copyPair = async () => {
    const ok = await copyText(pairLink);
    deckStore.toast(ok ? 'Ссылка с доступом скопирована' : 'Не удалось скопировать ссылку', ok ? 'success' : 'warn');
  };

  const openWeb = async () => {
    if (isDesktop) await openWebWithCode(pairLink);
    else await copyPair();
  };

  const onImportFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      deckStore.importBackup(text);
    } catch {
      deckStore.toast('Не удалось прочитать файл', 'warn');
    }
    if (fileRef.current) fileRef.current.value = '';
  };

  return (
    <div className="page settings-page">
      <div className="settings-grid">
        <AppearanceSettings />
        <section className="card settings-card">
          <h2 className="card-title">{t('Язык интерфейса')}</h2>
          <select aria-label={t('Язык интерфейса')} value={language} onChange={e => setLanguage(e.target.value as Language)}>
            <option value="ru"><Localized text={t("Русский")} /></option>
            <option value="en">English</option>
          </select>
        </section>
        <section className="card settings-card settings-sync-card">
          <div className="card-head">
            <div>
              <div className="eyebrow"><KeyRound size={13} /> <Localized text={t("Пространство")} /></div>
              <h2 className="card-title"><Localized text={"Синхронизация устройств"} /></h2>
            </div>
            <span className={cn('sync-badge', `sync-${sync.status}`)}>
              <span className="status-dot" /> {statusLabel}
            </span>
          </div>

          <p className="settings-lead">
            Один код — одно пространство. Десктоп, веб-версия и телефон объединяют ссылки, находки, план, сессии и настройки.
            Код является ключом шифрования, поэтому передавайте его только своим устройствам.
          </p>

          <div className="code-panel">
            <div>
              <span className="eyebrow"><Localized text={"Код пространства"} /></span>
              <code className="code-value">{code}</code>
            </div>
            <div className="code-actions">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => void copyText(code).then((ok) => deckStore.toast(ok ? 'Код скопирован' : 'Не удалось скопировать', ok ? 'success' : 'warn'))}>
                <Localized text={t("Копировать код")} />
              </button>
              <button type="button" className="btn btn-primary btn-sm" onClick={ui.openSync}>
                <Smartphone size={15} /> <Localized text={t("Подключить устройство")} />
              </button>
            </div>
          </div>

          <div className="sync-facts">
            <div><span>Relay</span><strong>MQTT · HiveMQ (WSS)</strong></div>
            <div><span><Localized text={"Последняя синхронизация"} /></span><strong>{sync.lastSyncAt ? timeAgo(sync.lastSyncAt, snap.now) : 'ещё не было'}</strong></div>
            <div><span><Localized text={"Устройство"} /></span><strong>{snap.deviceId}</strong></div>
            <div><span><Localized text={"Шифрование"} /></span><strong>AES-256-GCM · E2E</strong></div>
          </div>

          <div className="settings-actions">
            <button type="button" className="btn btn-ghost" onClick={() => void deckStore.syncNow()}>
              <RefreshCw size={15} className={cn((sync.status === 'syncing' || sync.status === 'connecting') && 'spin')} /> <Localized text={t("Синхронизировать сейчас")} />
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => void openWeb()}>
              <ArrowUpRight size={15} /> {isDesktop ? 'Открыть веб-версию с доступом' : 'Скопировать ссылку-приглашение'}
            </button>
            <button type="button" className="btn btn-ghost btn-danger-ghost" onClick={() => setConfirmNew(true)}>
              <Localized text={t("Новое пространство")} />
            </button>
          </div>
        </section>

        <section className="card settings-card settings-backup-card">
          <div className="card-head">
            <div>
              <div className="eyebrow"><FileJson size={13} /> <Localized text={t("Данные")} /></div>
              <h2 className="card-title"><Localized text={t("Импорт и экспорт")} /></h2>
            </div>
            <span className="card-note">JSON · CSV</span>
          </div>
          <p className="settings-lead">
            Резервная копия содержит все ссылки, находки, план, сессии, наблюдения и настройки вместе с кодом пространства.
            Импорт безопасно объединяет данные с текущими: совпадающие записи разрешаются по времени изменения, ничего не затирается слепо.
          </p>
          <div className="backup-stats">
            <span><strong>{linksCount}</strong> <Localized text={t("ссылок")} /></span>
            <span><strong>{findsCount}</strong> <Localized text={t("находок")} /></span>
            <span><strong>{sessionsCount}</strong> <Localized text={t("сессий")} /></span>
            <span><strong>{Object.values(snap.doc.watches).filter(isAlive).length}</strong> <Localized text={t("наблюдений")} /></span>
          </div>
          <div className="settings-actions">
            <button type="button" className="btn btn-primary" onClick={() => void deckStore.exportBackup()}>
              <Download size={15} /> <Localized text={t("Экспорт JSON")} />
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => fileRef.current?.click()}>
              <Upload size={15} /> <Localized text={t("Импорт JSON")} />
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => void deckStore.exportCsv()}>
              <Download size={15} /> <Localized text={t("Ссылки в CSV")} />
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              className="visually-hidden-input"
              onChange={(e) => void onImportFile(e.target.files?.[0])}
            />
          </div>
        </section>

        <section className="card settings-card settings-rhythm-card">
          <div className="card-head">
            <div>
              <div className="eyebrow"><RefreshCw size={13} /> <Localized text={t("Ритм")} /></div>
              <h2 className="card-title"><Localized text={t("Таймер, цели и автозапуск")} /></h2>
            </div>
            <span className="card-note"><Localized text={"синхронизируется"} /></span>
          </div>

          <div className="form-grid rhythm-grid">
            <label className="field">
              <span className="field-label"><Localized text={t("Длительность фокуса")} /></span>
              <select value={settings.focusMin} onChange={(e) => deckStore.updateSettings({ focusMin: Number(e.target.value) })}>
                {Array.from(new Set([...FOCUS_OPTIONS, settings.focusMin])).sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n} <Localized text={"мин"} /></option>)}
              </select>
            </label>
            <label className="field">
              <span className="field-label"><Localized text={t("Короткий перерыв")} /></span>
              <select value={settings.breakMin} onChange={(e) => deckStore.updateSettings({ breakMin: Number(e.target.value) })}>
                {Array.from(new Set([...BREAK_OPTIONS, settings.breakMin])).sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n} <Localized text={"мин"} /></option>)}
              </select>
            </label>
            <label className="field">
              <span className="field-label"><Localized text={t("Длинный отдых")} /></span>
              <select value={settings.longBreakMin} onChange={(e) => deckStore.updateSettings({ longBreakMin: Number(e.target.value) })}>
                {Array.from(new Set([...LONG_OPTIONS, settings.longBreakMin])).sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n} <Localized text={"мин"} /></option>)}
              </select>
            </label>
            <label className="field">
              <span className="field-label"><Localized text={t("Сессий до длинного отдыха")} /></span>
              <select value={settings.sessionsBeforeLongBreak} onChange={(e) => deckStore.updateSettings({ sessionsBeforeLongBreak: Number(e.target.value) })}>
                {Array.from(new Set([...CYCLE_OPTIONS, settings.sessionsBeforeLongBreak])).sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n} <Localized text={t("сессии")} /></option>)}
              </select>
            </label>
            <label className="field">
              <span className="field-label"><Localized text={t("Цель сессий в день")} /></span>
              <select value={settings.dailyGoal} onChange={(e) => deckStore.updateSettings({ dailyGoal: Number(e.target.value) })}>
                {Array.from(new Set([...GOAL_OPTIONS, settings.dailyGoal])).sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n} <Localized text={t("сессий")} /></option>)}
              </select>
            </label>
            <div className="field rhythm-toggles">
              <span className="field-label"><Localized text={t("Автозапуск")} /></span>
              <label className="inline-switch">
                <Switch checked={settings.autoStartBreaks} onChange={(next) => deckStore.updateSettings({ autoStartBreaks: next })} label="Автоматически начинать перерыв" />
                <span><Localized text={t("Перерыв сразу после фокуса")} /></span>
              </label>
              <label className="inline-switch">
                <Switch checked={settings.autoStartFocus} onChange={(next) => deckStore.updateSettings({ autoStartFocus: next })} label="Автоматически начинать фокус" />
                <span><Localized text={t("Фокус сразу после перерыва")} /></span>
              </label>
            </div>
          </div>
          <p className="settings-note">Изменения длительности применяются к следующему запуску таймера. Текущая идущая сессия не сбрасывается.</p>
        </section>

        <section className="card settings-card settings-storage-card">
          <div className="card-head">
            <div>
              <div className="eyebrow"><HardDrive size={13} /> <Localized text={"Устройство"} /></div>
              <h2 className="card-title"><Localized text={t("Локальное хранилище")} /></h2>
            </div>
            <span className="card-note">{isDesktop ? 'нативное приложение' : 'браузер'}</span>
          </div>
          <div className="storage-list">
            <div><span><Localized text={t("Хранилище")} /></span><strong><Database size={13} /> {info.storageKind}</strong></div>
            {info.dbPath && <div className="storage-path"><span><Localized text={t("Файл базы")} /></span><code>{info.dbPath}</code></div>}
            <div><span><Localized text={t("Платформа")} /></span><strong>{isDesktop ? `Desktop · ${info.os}` : `Web · ${info.os}`}</strong></div>
            <div><span><Localized text={t("Версия")} /></span><strong>Focus Deck {info.version}</strong></div>
            <div><span><Localized text={t("ID устройства")} /></span><strong>{snap.deviceId}</strong></div>
            <div><span><Localized text={t("Последнее сохранение")} /></span><strong><Localized text={"автоматически, при каждом изменении"} /></strong></div>
          </div>
          <p className="settings-note">
            {isDesktop
              ? 'Приложение работает автономно: все данные лежат в SQLite на этом компьютере и доступны без интернета. Приложение открывается в собственном окне и не требует браузера.'
              : 'Веб-версия сохраняет данные в IndexedDB этого браузера и работает офлайн после первого открытия. Установите её как PWA, чтобы запускать с рабочего стола.'}
          </p>
        </section>

        <section className="card settings-card settings-download-card">
          <div className="card-head">
            <div>
              <div className="eyebrow"><Download size={13} /> <Localized text={t("Загрузка")} /></div>
              <h2 className="card-title"><Localized text={t("Скачать для компьютера")} /></h2>
            </div>
            <span className="card-note">{info.version}</span>
          </div>
          <p className="settings-lead">
            Полноценное приложение для Windows и Linux: своё окно, локальная база SQLite, работа без интернета и встроенный
            браузер. Один клик — прямая загрузка файла с GitHub Releases.
          </p>
          <div className="settings-actions">
            <button type="button" className="btn btn-primary" onClick={ui.openDownload} data-action="open-download">
              <Download size={15} /> {preferredDownload === 'windows-installer'
                ? 'Скачать для Windows (.exe)'
                : preferredDownload === 'linux-appimage'
                  ? 'Скачать для Linux (AppImage)'
                  : 'Выбрать файл для своей системы'}
            </button>
            <a className="btn btn-ghost" href={RELEASES_URL} target="_blank" rel="noopener noreferrer">
              <ArrowUpRight size={15} /> <Localized text={t("Все релизы на GitHub")} />
            </a>
          </div>
          <p className="settings-note">
            Linux: AppImage (<code>chmod +x</code> и запуск), <code>.deb</code> или <code>.tar.gz</code>. Windows: установщик
            или portable <code>.exe</code>. Файлы также лежат на странице релизов GitHub.
          </p>
        </section>

        <section className="card settings-card settings-opensource-card">
          <div className="card-head">
            <div>
              <div className="eyebrow"><Github size={13} /> <Localized text={t("Открытый код")} /></div>
              <h2 className="card-title"><Localized text={"Исходный код и безопасность"} /></h2>
            </div>
            <span className="card-note">{LICENSE_NAME}</span>
          </div>
          <p className="settings-lead">
            Focus Deck — открытый проект под лицензией {LICENSE_NAME}. Код, сборки и политика безопасности опубликованы на
            GitHub: можно проверить, как работает приложение, сообщить об уязвимости или предложить улучшение.
          </p>
          <div className="opensource-grid">
            <a className="opensource-link" href={SOURCE_URL} target="_blank" rel="noopener noreferrer" data-link="source">
              <span className="opensource-icon"><Code2 size={17} /></span>
              <span><strong><Localized text={t("Исходный код")} /></strong><small>github.com/tamerlan4566-bot/focus-deck</small></span>
              <ArrowUpRight size={15} />
            </a>
            <a className="opensource-link" href={LICENSE_URL} target="_blank" rel="noopener noreferrer" data-link="license">
              <span className="opensource-icon"><Scale size={17} /></span>
              <span><strong><Localized text={t("Лицензия")} /> {LICENSE_NAME}</strong><small><Localized text={"свободное использование, изменение и распространение"} /></small></span>
              <ArrowUpRight size={15} />
            </a>
            <a className="opensource-link" href={SECURITY_URL} target="_blank" rel="noopener noreferrer" data-link="security">
              <span className="opensource-icon"><ShieldCheck size={17} /></span>
              <span><strong><Localized text={"Политика безопасности"} /></strong><small><Localized text={"как сообщить об уязвимости и что уже защищено"} /></small></span>
              <ArrowUpRight size={15} />
            </a>
            <a className="opensource-link" href={CONTRIBUTING_URL} target="_blank" rel="noopener noreferrer" data-link="contributing">
              <span className="opensource-icon"><FileJson size={17} /></span>
              <span><strong><Localized text={t("Как помочь проекту")} /></strong><small><Localized text={"сборка из исходников, тесты и пул-реквесты"} /></small></span>
              <ArrowUpRight size={15} />
            </a>
          </div>
          <div className="about-foot">
            <ShieldCheck size={14} /> <Localized text={t("Сообщить о проблеме:")} /> <a href={ISSUES_URL} target="_blank" rel="noopener noreferrer">GitHub Issues</a>
          </div>
        </section>

        <section className="card settings-card settings-about-card">
          <div className="card-head">
            <div>
              <div className="eyebrow"><ShieldCheck size={13} /> <Localized text={"Архитектура"} /></div>
              <h2 className="card-title"><Localized text={"Как разрешаются конфликты"} /></h2>
            </div>
          </div>
          <ul className="about-list">
            <li>
              <span className="about-num">01</span>
              <div><strong>Local-first</strong><p>Любое действие сначала сохраняется в локальную базу. Интернет нужен только для обмена с другими устройствами.</p></div>
            </li>
            <li>
              <span className="about-num">02</span>
              <div><strong><Localized text={"Поля важнее файлов"} /></strong><p>Каждое поле записи помечается гибридными логическими часами (HLC). При одновременных правках разных полей сохраняются обе, одного поля — побеждает более поздняя по HLC, при равенстве — устройство с большим ID.</p></div>
            </li>
            <li>
              <span className="about-num">03</span>
              <div><strong><Localized text={"Удаления и офлайн"} /></strong><p>Удаление — тумбстоун, который побеждает конкурентные правки и путешествует вместе с данными. Пока устройство офлайн, изменения копятся локально и уходят при следующем подключении.</p></div>
            </li>
            <li>
              <span className="about-num">04</span>
              <div><strong><Localized text={"Слепой relay"} /></strong><p>Брокер MQTT хранит один сжатый зашифрованный снимок пространства (AES-256-GCM) и не видит его содержимое. Ключ выводится из кода пространства и никуда не отправляется.</p></div>
            </li>
          </ul>
          <div className="about-foot"><Wifi size={14} /> <Localized text={"Транспорт:"} /> {sync.broker}</div>
        </section>
      </div>

      <ConfirmDialog
        open={confirmNew}
        title="Создать новое пространство?"
        message={
          <>
            Приложение сгенерирует новый код и стартовый набор данных. Текущее пространство останется в облаке под старым кодом —
            сохраните его код, если хотите вернуться. Это устройство переключится на новое пространство.
          </>
        }
        confirmLabel="Создать новое"
        onClose={() => setConfirmNew(false)}
        onConfirm={() => void deckStore.createNewWorkspace()}
      />
    </div>
  );
}
