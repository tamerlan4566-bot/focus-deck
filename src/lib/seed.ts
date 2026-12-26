import type {
  ExternalApp,
  ExternalAppItem,
  FindItem,
  LinkItem,
  PlanItem,
  RadarItem,
  SessionItem,
  Settings,
  Stamped,
  Stamp,
  WorkspaceDoc,
} from '../types';
import type { HLC } from './crdt';

export const DEFAULT_APP_ID = 'app-default';

export const DEFAULT_SETTINGS: Omit<Settings, '_m'> = {
  focusMin: 25,
  breakMin: 5,
  longBreakMin: 15,
  sessionsBeforeLongBreak: 4,
  autoStartBreaks: false,
  autoStartFocus: false,
  dailyGoal: 6,
  sound: 'rain',
  volume: 0.35,
  quiet: false,
  externalApp: { name: 'Obsidian', url: 'https://obsidian.md' },
  radarAuto: true,
};

function stamped<T extends object>(fields: T, stamp: Stamp): T & Stamped {
  const meta: Record<string, Stamp> = {};
  for (const key of Object.keys(fields)) meta[key] = stamp;
  return { ...fields, _m: meta };
}

/** A workspace with no user data. Used while joining an existing workspace. */
export function createBlankDoc(): WorkspaceDoc {
  return {
    schema: 2,
    links: {},
    finds: {},
    plan: {},
    sessions: {},
    watches: {},
    radarEvents: {},
    apps: {},
    settings: { ...DEFAULT_SETTINGS, externalApp: { ...DEFAULT_SETTINGS.externalApp }, _m: {} },
  };
}

/**
 * Adds collections introduced after the first release (connected apps) to an
 * older stored/imported document. Deterministic, so every device upgrading the
 * same legacy workspace derives the same app id and converges on sync.
 */
export function upgradeDoc(doc: WorkspaceDoc): WorkspaceDoc {
  const existing = (doc as Partial<WorkspaceDoc>).apps;
  if (existing && typeof existing === 'object' && !Array.isArray(existing)) return doc;
  const settings = (doc.settings ?? {}) as unknown as Record<string, unknown>;
  const rawExt = settings.externalApp;
  const ext: ExternalApp =
    rawExt && typeof rawExt === 'object'
      ? {
          name: typeof (rawExt as ExternalApp).name === 'string' && (rawExt as ExternalApp).name.trim() ? (rawExt as ExternalApp).name.trim() : DEFAULT_SETTINGS.externalApp.name,
          url: typeof (rawExt as ExternalApp).url === 'string' && (rawExt as ExternalApp).url.trim() ? (rawExt as ExternalApp).url.trim() : DEFAULT_SETTINGS.externalApp.url,
        }
      : { ...DEFAULT_SETTINGS.externalApp };
  const meta = settings._m as Record<string, string> | undefined;
  const stamp = (meta && typeof meta.externalApp === 'string' && meta.externalApp) || '1:0:legacy';
  const legacy: ExternalAppItem = {
    id: DEFAULT_APP_ID,
    name: ext.name,
    url: ext.url,
    createdAt: 0,
    updatedAt: 0,
    _m: {},
  };
  for (const key of ['name', 'url', 'createdAt', 'updatedAt']) legacy._m[key] = stamp;
  return { ...doc, apps: { [legacy.id]: legacy } };
}

export function createSeedDoc(hlc: HLC, now = Date.now()): WorkspaceDoc {
  const HOUR = 60 * 60 * 1000;
  const DAY = 24 * HOUR;
  const dayAt = (daysAgo: number, hour: number, minute = 0): number => {
    const d = new Date(now);
    d.setDate(d.getDate() - daysAgo);
    d.setHours(hour, minute, 0, 0);
    return d.getTime();
  };
  const settings = stamped<Omit<Settings, '_m'>>(
    { ...DEFAULT_SETTINGS, externalApp: { ...DEFAULT_SETTINGS.externalApp } },
    hlc.next(),
  );

  const link = (
    id: string,
    url: string,
    title: string,
    domain: string,
    status: LinkItem['status'],
    tags: string[],
    notes: string,
    progress: number,
    topic: string,
    createdAt: number,
    updatedAt: number,
    extra: Partial<LinkItem> = {},
  ): LinkItem => stamped({ id, url, title, domain, status, tags, notes, progress, topic, createdAt, updatedAt, ...extra }, hlc.next());

  const links: LinkItem[] = [
    link(
      'lnk-linear',
      'https://linear.app/method',
      'Linear Method: как команда держит темп',
      'linear.app',
      'active',
      ['продукт', 'процесс'],
      'Забрать три практики: короткие циклы, явные владельцы, ритуал пятничных итогов. Особенно интересен раздел про «тихие» недели без релизов.',
      65,
      'Продукт',
      now - 6 * DAY,
      now - 2 * HOUR,
      { openCount: 4, lastOpenedAt: now - 23 * HOUR },
    ),
    link(
      'lnk-dense',
      'https://densediscovery.com',
      'Dense Discovery — еженедельник о дизайне и внимании',
      'densediscovery.com',
      'active',
      ['дизайн', 'рассылки'],
      'Выпуск #312: подборка спокойных интерфейсов и эссе про цифровые сады. Идея для недельного обзора.',
      40,
      'Дизайн',
      now - 4 * DAY,
      now - 5 * HOUR,
      { openCount: 3, lastOpenedAt: now - 4 * HOUR },
    ),
    link(
      'lnk-marginalian',
      'https://www.themarginalian.org',
      'The Marginalian — архив эссе о внимании',
      'themarginalian.org',
      'queued',
      ['чтение', 'эссе'],
      'Начать с подборки про медленное чтение. Сохранить две-три цитаты в архив находок.',
      0,
      'Чтение',
      now - 3 * DAY,
      now - 3 * DAY,
    ),
    link(
      'lnk-press',
      'https://press.stripe.com',
      'Stripe Press — книги для строителей',
      'press.stripe.com',
      'done',
      ['книги', 'идеи'],
      'Изучено: выбраны «Working in Public» и «The Making of Prince of Persia». Обе — в список на следующий месяц.',
      100,
      'Идеи',
      now - 10 * DAY,
      now - 1 * DAY,
      { openCount: 2, lastOpenedAt: now - 26 * HOUR },
    ),
    link(
      'lnk-every',
      'https://every.to',
      'Every — инструменты мышления и письма',
      'every.to',
      'paused',
      ['медиа', 'письмо'],
      'Отложено до возвращения к эссе. Интересна связка с архивом находок и еженедельным обзором.',
      25,
      'Медиа',
      now - 5 * DAY,
      now - 2 * DAY,
    ),
    link(
      'lnk-arena',
      'https://www.are.na',
      'Are.na — каналы и связи между идеями',
      'are.na',
      'queued',
      ['архив', 'связи'],
      'Посмотреть, как устроены каналы-коллекции: блоки, связи, вложенность. Хороший референс для витрины находок.',
      10,
      'Архив',
      now - 2 * DAY,
      now - 8 * HOUR,
    ),
    link(
      'lnk-cosmos',
      'https://www.cosmos.so',
      'Cosmos — визуальный архив находок',
      'cosmos.so',
      'queued',
      ['визуал', 'архив'],
      'Спокойная альтернатива Pinterest. Забрать идею кластеров и мягких обложек для карточек.',
      0,
      'Дизайн',
      now - 1 * DAY,
      now - 1 * DAY,
    ),
  ];

  const find = (
    id: string,
    url: string,
    title: string,
    domain: string,
    comment: string,
    tags: string[],
    related: string[],
    topic: string,
    createdAt: number,
    updatedAt: number,
  ): FindItem => stamped({ id, url, title, domain, comment, tags, related, topic, createdAt, updatedAt }, hlc.next());

  const finds: FindItem[] = [
    find(
      'fnd-dense',
      'https://densediscovery.com',
      'Dense Discovery',
      'densediscovery.com',
      'Лучший еженедельник о дизайне, технологиях и внимании: десять находок без шума и гонки за кликами.',
      ['дизайн', 'рассылки'],
      ['fnd-marginalian', 'fnd-readwise'],
      'Дизайн',
      now - 8 * DAY,
      now - 3 * DAY,
    ),
    find(
      'fnd-cosmos',
      'https://www.cosmos.so',
      'Cosmos',
      'cosmos.so',
      'Визуальный архив, который хочется пополнять. Спокойные кластеры и обложки — как раз то настроение, к которому тянется Focus Deck.',
      ['визуал', 'архив'],
      ['fnd-arena'],
      'Дизайн',
      now - 7 * DAY,
      now - 2 * DAY,
    ),
    find(
      'fnd-readwise',
      'https://readwise.io/reader',
      'Readwise Reader',
      'readwise.io',
      'Входящий буфер для длинных текстов и highlights. Хорош как первый шаг перед разбором ссылки — не как склад.',
      ['чтение', 'инструменты'],
      ['fnd-dense', 'fnd-marginalian', 'fnd-arena', 'fnd-press'],
      'Чтение',
      now - 6 * DAY,
      now - 3 * DAY,
    ),
    find(
      'fnd-arena',
      'https://www.are.na',
      'Are.na',
      'are.na',
      'Каналы-коллекции, где связи важнее алгоритма. Блоки и связи — почти готовая модель для архива находок.',
      ['связи', 'архив'],
      ['fnd-cosmos', 'fnd-readwise'],
      'Архив',
      now - 5 * DAY,
      now - 2 * DAY,
    ),
    find(
      'fnd-marginalian',
      'https://www.themarginalian.org',
      'The Marginalian',
      'themarginalian.org',
      'Эссе, которые никуда не торопятся. Место, куда возвращаешься за медленным чтением и точными формулировками.',
      ['чтение', 'эссе'],
      ['fnd-dense', 'fnd-readwise'],
      'Чтение',
      now - 4 * DAY,
      now - 1 * DAY,
    ),
    find(
      'fnd-press',
      'https://press.stripe.com',
      'Stripe Press',
      'press.stripe.com',
      'Книги о технологиях и экономике с очень аккуратной редактурой. Обложки — отдельный вид удовольствия.',
      ['книги', 'идеи'],
      ['fnd-readwise'],
      'Идеи',
      now - 9 * DAY,
      now - 4 * DAY,
    ),
  ];

  const planItem = (
    id: string,
    title: string,
    done: boolean,
    pomodoros: number,
    donePomodoros: number,
    linkId: string | undefined,
    createdAt: number,
  ): PlanItem =>
    stamped(
      {
        id,
        title,
        done,
        pomodoros,
        donePomodoros,
        ...(linkId ? { linkId } : {}),
        createdAt,
        updatedAt: now - HOUR,
      },
      hlc.next(),
    );

  const plan: PlanItem[] = [
    planItem('pln-linear', 'Разобрать Linear Method: темп и ритм команды', false, 2, 1, 'lnk-linear', now - 5 * HOUR),
    planItem('pln-notes', 'Дописать заметки к находкам в архиве', false, 1, 0, undefined, now - 4.6 * HOUR),
    planItem('pln-weekly', 'Собрать подборку для недельного обзора', false, 2, 0, 'lnk-dense', now - 4.2 * HOUR),
    planItem('pln-inbox', 'Разобрать входящие ссылки за неделю', true, 1, 1, undefined, now - 3.8 * HOUR),
  ];

  const session = (
    id: string,
    endedAt: number,
    minutes: number,
    label: string,
    domain: string,
    topic: string,
    linkId?: string,
    linkTitle?: string,
    planId?: string,
  ): SessionItem =>
    stamped(
      {
        id,
        startedAt: endedAt - minutes * 60_000,
        endedAt,
        minutes,
        label,
        domain,
        topic,
        ...(linkId ? { linkId } : {}),
        ...(linkTitle ? { linkTitle } : {}),
        ...(planId ? { planId } : {}),
      },
      hlc.next(),
    );

  const sessions: SessionItem[] = [
    session('ses-today-1', now - 108 * 60_000, 25, 'Разобрать Linear Method: темп и ритм команды', 'linear.app', 'Продукт', 'lnk-linear', 'Linear Method: как команда держит темп', 'pln-linear'),
    session('ses-today-2', now - 36 * 60_000, 25, 'Свободный фокус', '', 'Другое'),
    session('ses-y1', dayAt(1, 12, 5), 25, 'Dense Discovery — свежий выпуск', 'densediscovery.com', 'Дизайн', 'lnk-dense', 'Dense Discovery — еженедельник о дизайне и внимании'),
    session('ses-y2', dayAt(1, 15, 30), 25, 'The Marginalian — медленное чтение', 'themarginalian.org', 'Чтение', 'lnk-marginalian', 'The Marginalian — архив эссе о внимании'),
    session('ses-y3', dayAt(1, 18, 10), 25, 'Are.na — связи и коллекции', 'are.na', 'Архив', 'lnk-arena', 'Are.na — каналы и связи между идеями'),
    session('ses-d2-1', dayAt(2, 10, 20), 25, 'Stripe Press — каталог книг', 'press.stripe.com', 'Идеи', 'lnk-press', 'Stripe Press — книги для строителей'),
    session('ses-d2-2', dayAt(2, 16, 40), 25, 'Every — письмо и мышление', 'every.to', 'Медиа', 'lnk-every', 'Every — инструменты мышления и письма'),
    session('ses-d4', dayAt(4, 11, 15), 25, 'Linear Method: тихие недели', 'linear.app', 'Продукт', 'lnk-linear', 'Linear Method: как команда держит темп'),
    session('ses-d6-1', dayAt(6, 10, 0), 25, 'Linear Method: короткие циклы', 'linear.app', 'Продукт', 'lnk-linear', 'Linear Method: как команда держит темп'),
    session('ses-d6-2', dayAt(6, 13, 30), 25, 'Dense Discovery — архив выпусков', 'densediscovery.com', 'Дизайн', 'lnk-dense', 'Dense Discovery — еженедельник о дизайне и внимании'),
    session('ses-d6-3', dayAt(6, 17, 0), 25, 'Cosmos — визуальные кластеры', 'cosmos.so', 'Дизайн', 'lnk-cosmos', 'Cosmos — визуальный архив находок'),
  ];

  const watch = (
    id: string,
    url: string,
    title: string,
    cadence: RadarItem['cadence'],
    status: RadarItem['status'],
    note: string,
    createdAt: number,
  ): RadarItem =>
    stamped(
      { id, url, title, cadence, status, note, checkCount: 0, changeCount: 0, createdAt, updatedAt: createdAt },
      hlc.next(),
    );

  const watches: RadarItem[] = [
    watch('wch-stripe', 'https://press.stripe.com', 'Stripe Press — новые книги', 'daily', 'watching', 'Следить за анонсами новых книг и обновлением каталога.', now - 2 * DAY),
    watch('wch-dense', 'https://densediscovery.com', 'Dense Discovery — свежий выпуск', 'weekly', 'planned', 'Проверять по средам: новый выпуск и тема недели.', now - 2 * DAY),
    watch('wch-linear', 'https://linear.app/changelog', 'Linear Changelog', 'daily', 'watching', 'Искать обновления про ритм работы и планирование.', now - 1 * DAY),
  ];

  const defaultApp: ExternalAppItem = stamped(
    {
      id: DEFAULT_APP_ID,
      name: settings.externalApp.name,
      url: settings.externalApp.url,
      createdAt: now - 9 * DAY,
      updatedAt: now - 9 * DAY,
    },
    hlc.next(),
  );

  return {
    schema: 2,
    links: Object.fromEntries(links.map((item) => [item.id, item])),
    finds: Object.fromEntries(finds.map((item) => [item.id, item])),
    plan: Object.fromEntries(plan.map((item) => [item.id, item])),
    sessions: Object.fromEntries(sessions.map((item) => [item.id, item])),
    watches: Object.fromEntries(watches.map((item) => [item.id, item])),
    radarEvents: {},
    apps: { [defaultApp.id]: defaultApp },
    settings,
  };
}
