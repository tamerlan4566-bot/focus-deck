export type Stamp = string;

export interface Stamped {
  _m: Record<string, Stamp>;
  _x?: Stamp;
}

export type LinkStatus = 'queued' | 'active' | 'paused' | 'done';
export type SoundId = 'silence' | 'rain' | 'pink' | 'fire' | 'wind' | 'ocean';
export type TimerMode = 'focus' | 'break' | 'longBreak';
export type Cadence = 'hourly' | 'daily' | 'weekly';
export type WatchStatus = 'planned' | 'watching' | 'paused';
export type Topic =
  | 'Продукт'
  | 'Дизайн'
  | 'Разработка'
  | 'Чтение'
  | 'Медиа'
  | 'Идеи'
  | 'Архив'
  | 'Личное'
  | 'Другое';

export interface LinkItem extends Stamped {
  id: string;
  url: string;
  title: string;
  domain: string;
  status: LinkStatus;
  tags: string[];
  notes: string;
  progress: number;
  topic: string;
  createdAt: number;
  updatedAt: number;
  lastOpenedAt?: number;
  openCount?: number;
}

export interface FindItem extends Stamped {
  id: string;
  url: string;
  title: string;
  domain: string;
  comment: string;
  tags: string[];
  related: string[];
  topic: string;
  createdAt: number;
  updatedAt: number;
}

export interface PlanItem extends Stamped {
  id: string;
  title: string;
  done: boolean;
  pomodoros: number;
  donePomodoros: number;
  linkId?: string;
  createdAt: number;
  updatedAt: number;
}

export interface SessionItem extends Stamped {
  id: string;
  startedAt: number;
  endedAt: number;
  minutes: number;
  label: string;
  domain: string;
  topic: string;
  linkId?: string;
  linkTitle?: string;
  planId?: string;
}

export interface RadarItem extends Stamped {
  id: string;
  url: string;
  title: string;
  cadence: Cadence;
  status: WatchStatus;
  note: string;
  lastCheckedAt?: number;
  lastChangedAt?: number;
  lastHash?: string;
  lastTitle?: string;
  lastExcerpt?: string;
  lastError?: string;
  checkCount: number;
  changeCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface RadarEvent extends Stamped {
  id: string;
  watchId: string;
  at: number;
  kind: 'baseline' | 'changed' | 'error' | 'note';
  summary: string;
  url: string;
  title: string;
}

export interface ExternalApp {
  name: string;
  url: string;
}

/** A connected external app / local tool that can be opened inside Focus Deck. */
export interface ExternalAppItem extends Stamped {
  id: string;
  name: string;
  url: string;
  createdAt: number;
  updatedAt: number;
  lastOpenedAt?: number;
}

export interface Settings extends Stamped {
  focusMin: number;
  breakMin: number;
  longBreakMin: number;
  sessionsBeforeLongBreak: number;
  autoStartBreaks: boolean;
  autoStartFocus: boolean;
  dailyGoal: number;
  sound: SoundId;
  volume: number;
  quiet: boolean;
  externalApp: ExternalApp;
  radarAuto: boolean;
}

export interface WorkspaceDoc {
  schema: 2;
  links: Record<string, LinkItem>;
  finds: Record<string, FindItem>;
  plan: Record<string, PlanItem>;
  sessions: Record<string, SessionItem>;
  watches: Record<string, RadarItem>;
  radarEvents: Record<string, RadarEvent>;
  apps: Record<string, ExternalAppItem>;
  settings: Settings;
}

export interface TimerState {
  mode: TimerMode;
  running: boolean;
  endsAt: number | null;
  remainingSec: number;
  round: number;
  startedAt: number | null;
}

export type OverviewCardId =
  | 'timer'
  | 'clock'
  | 'sound'
  | 'plan'
  | 'stats'
  | 'external'
  | 'recent-links'
  | 'recent-finds';

export interface OverviewCardLayout {
  /** Width in columns of the 12-column overview grid. */
  cols: number;
  /** Logical rows spanned (timer uses 2 by default so clock + sound stack beside it). */
  rows?: number;
  /** Minimum card height in px, chosen by dragging the bottom resize handle. */
  minH?: number;
}

export interface OverviewLayout {
  order: OverviewCardId[];
  cards: Partial<Record<OverviewCardId, OverviewCardLayout>>;
}

export interface BrowserHistoryEntry {
  url: string;
  title: string;
  host: string;
  visitedAt: number;
}

/** Local (never synced) built-in browser session: restored after a restart. */
export interface BrowserState {
  open: boolean;
  /** True while the start page (recents) is shown instead of a loaded page; Back still returns to the last page. */
  home: boolean;
  /** URL the embedded view is asked to load; null shows the start page with recents. */
  target: string | null;
  /** Incremented for every explicit (re)load so the view can remount when needed. */
  navSeq: number;
  /** Last known real page URL (updated by in-site navigation as well). */
  url: string | null;
  title: string;
  /** Navigation stack of the built-in browser (used for web back/forward and restored on launch). */
  stack: string[];
  index: number;
  /**
   * False right after an explicit load (address bar, Back/Forward, reload) until the view reports its
   * first real location: the first self-reported URL replaces the requested one (server redirects),
   * anything after that is a regular in-site navigation that gets pushed onto the stack.
   */
  landed: boolean;
}

export interface RuntimeState {
  deviceId: string;
  timer: TimerState;
  activePlanId: string | null;
  activeLinkId?: string | null;
  embeddedAppId?: string | null;
  overviewLayout?: OverviewLayout;
  editLocked?: boolean;
  browser?: BrowserState;
  browserHistory?: BrowserHistoryEntry[];
}

export interface TrayState {
  mode: TimerMode;
  running: boolean;
  remainingSec: number;
}

export type DesktopCommand = 'timer-toggle' | 'timer-reset';

export interface StoredWorkspace {
  doc: WorkspaceDoc;
  workspaceCode: string;
  savedAt: number;
}

export type OsKind = 'windows' | 'linux' | 'macos' | 'android' | 'ios' | 'unknown';

export interface AppInfo {
  platform: 'desktop' | 'web';
  os: string;
  /** Normalised OS family: drives platform-specific chrome (Linux window frame) and download suggestions. */
  osKind: OsKind;
  version: string;
  dbPath?: string;
  storageKind: string;
  webUrl: string;
}

export type SyncStatus = 'connecting' | 'syncing' | 'synced' | 'offline' | 'error';

export interface SyncState {
  status: SyncStatus;
  lastSyncAt: number | null;
  error: string | null;
  workspaceCode: string;
  deviceId: string;
  broker: string;
}

export type ToastTone = 'info' | 'success' | 'warn';

export interface ToastMessage {
  id: number;
  message: string;
  tone: ToastTone;
}

export function isAlive<T extends Stamped>(item: T | undefined | null): item is T {
  return !!item && !item._x;
}
