export type Stamp = string;

export interface Stamped {
  _m: Record<string, Stamp>;
  _x?: Stamp;
}

export type LinkStatus = 'queued' | 'active' | 'paused' | 'done';
export type SoundId = 'silence' | 'rain' | 'pink';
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

export interface RuntimeState {
  deviceId: string;
  timer: TimerState;
  activePlanId: string | null;
  activeLinkId?: string | null;
  embeddedAppId?: string | null;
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

export interface AppInfo {
  platform: 'desktop' | 'web';
  os: string;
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
