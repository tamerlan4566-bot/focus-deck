import { getSoundMix } from '../lib/soundMix';
import { useSyncExternalStore } from 'react';
import {
  type AppInfo,
  type BrowserHistoryEntry,
  type BrowserState,
  type Cadence,
  type DesktopCommand,
  type ExternalAppItem,
  type OverviewCardId,
  type OverviewLayout,
  type FindItem,
  type LinkItem,
  type LinkStatus,
  type PlanItem,
  type RadarEvent,
  type RadarItem,
  type RuntimeState,
  type Settings,
  type SoundId,
  type Stamped,
  type Stamp,
  type SyncState,
  type TimerMode,
  type TimerState,
  type ToastMessage,
  type ToastTone,
  type WatchStatus,
  type WorkspaceDoc,
  isAlive,
} from '../types';
import { HLC, mergeDocs } from '../lib/crdt';
import { formatCode, generateWorkspaceCode, isValidCode, normalizeCode } from '../lib/crypto';
import { domainOf, isValidHttpUrl, normalizeAppUrl, normalizeUrl, titleFromUrl } from '../lib/domain';
import { randomHex, uid } from '../lib/id';
import {
  defaultOverviewLayout,
  moveOverviewCard,
  resizeOverviewCard,
  resetOverviewCard,
  sanitizeOverviewLayout,
  shiftOverviewCard,
} from '../lib/layout';
import {
  createBrowserState,
  prepareBrowserUrl,
  pushBrowserVisit,
  removeBrowserVisit,
  sanitizeBrowserHistory,
  sanitizeBrowserState,
  stepBrowserStack,
  syncBrowserStack,
} from '../lib/browser';
import { createBlankDoc, createSeedDoc, DEFAULT_APP_ID, DEFAULT_SETTINGS, upgradeDoc } from '../lib/seed';
import type { ParsedBookmark } from '../lib/bookmarks';
import { SYNC_BROKER, SyncEngine, type EngineStatus } from '../lib/sync';
import {
  getAppInfo,
  loadStoredRuntime,
  loadStoredWorkspace,
  openExternal as bridgeOpenExternal,
  saveStoredRuntime,
  saveStoredWorkspace,
  saveTextFile,
} from '../lib/storage';
import { buildBackup, linksToCsv, parseBackup } from '../lib/export';
import { buildSnapshot, fetchRadarHtml } from '../lib/radar';
import { CADENCE_META, LINK_STATUS_META, TOPICS } from '../lib/meta';
import { soundEngine } from '../lib/audio';
import { dayKey, pluralRu, startOfDay } from '../lib/time';

export interface DeckSnapshot {
  ready: boolean;
  fatalError: string | null;
  doc: WorkspaceDoc;
  workspaceCode: string;
  deviceId: string;
  appInfo: AppInfo;
  sync: SyncState;
  timer: TimerState;
  activePlanId: string | null;
  embeddedAppId: string | null;
  /** Edit lock: when true, card drag/resize and content edits are blocked. Local to the device. */
  editLocked: boolean;
  overviewLayout: OverviewLayout;
  browser: BrowserState;
  browserHistory: BrowserHistoryEntry[];
  now: number;
  toasts: ToastMessage[];
  checkingWatchIds: string[];
  lastRemoteAt: number | null;
  awaitingSeed: boolean;
  pairSuggestion: string | null;
}

const PLACEHOLDER_INFO: AppInfo = {
  platform: 'web',
  os: 'web',
  osKind: 'unknown',
  version: '1.4.1',
  storageKind: 'IndexedDB',
  webUrl: 'https://tamerlan4566-bot.github.io/focus-deck/',
};

function defaultTimer(focusMin = 25): TimerState {
  return {
    mode: 'focus',
    running: false,
    endsAt: null,
    remainingSec: focusMin * 60,
    round: 0,
    startedAt: null,
  };
}

function durationFor(mode: TimerMode, settings: Pick<Settings, 'focusMin' | 'breakMin' | 'longBreakMin'>): number {
  if (mode === 'focus') return Math.max(1, Math.round(settings.focusMin)) * 60;
  if (mode === 'break') return Math.max(1, Math.round(settings.breakMin)) * 60;
  return Math.max(1, Math.round(settings.longBreakMin)) * 60;
}

function normalizeTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const tag = raw.trim().toLowerCase().replace(/^#/, '').replace(/\s+/g, ' ').slice(0, 28);
    if (tag && !seen.has(tag)) {
      seen.add(tag);
      out.push(tag);
    }
  }
  return out.slice(0, 12);
}

function setFields<T extends object>(entity: T, fields: Record<string, unknown>, stamp: Stamp): void {
  const target = entity as unknown as Record<string, unknown>;
  const meta = ((target._m as Record<string, Stamp> | undefined) ?? {}) as Record<string, Stamp>;
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) delete target[key];
    else target[key] = value;
    meta[key] = stamp;
  }
  target._m = meta;
}

function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (a && b && typeof a === 'object' && typeof b === 'object') return JSON.stringify(a) === JSON.stringify(b);
  return false;
}

/**
 * Keeps only fields whose values really differ from the current entity.
 * Forms submit every field, so re-stamping unchanged ones would let a stale form
 * overwrite a concurrent edit made on another device (per-field LWW must only
 * see fields the user actually touched).
 */
function changedFields(current: object, candidate: Record<string, unknown>): Record<string, unknown> {
  const cur = current as unknown as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(candidate)) {
    if (!sameValue(cur[key], value)) out[key] = value;
  }
  return out;
}

function sortedAlive<T extends Stamped & { createdAt?: number; updatedAt?: number }>(collection: Record<string, T>, key: 'createdAt' | 'updatedAt' = 'createdAt'): T[] {
  return Object.values(collection)
    .filter(isAlive)
    .sort((a, b) => (a[key] ?? 0) - (b[key] ?? 0));
}

function nextUndonePlan(doc: WorkspaceDoc, excludeId?: string): string | null {
  const candidates = sortedAlive(doc.plan).filter((p) => !p.done && p.id !== excludeId);
  return candidates[0]?.id ?? null;
}

function validTimer(raw: TimerState | undefined): TimerState | null {
  if (!raw || typeof raw !== 'object') return null;
  if (!['focus', 'break', 'longBreak'].includes(raw.mode)) return null;
  const remaining = Number.isFinite(raw.remainingSec) ? Math.max(0, Math.round(raw.remainingSec)) : 0;
  const running = !!raw.running && typeof raw.endsAt === 'number' && raw.endsAt > 0;
  return {
    mode: raw.mode,
    running,
    endsAt: running ? (raw.endsAt as number) : null,
    remainingSec: remaining,
    round: Number.isFinite(raw.round) ? Math.max(0, Math.round(raw.round)) : 0,
    startedAt: typeof raw.startedAt === 'number' ? raw.startedAt : null,
  };
}

class DeckStore {
  private snapshot: DeckSnapshot;
  private listeners = new Set<() => void>();
  private hlc = new HLC('boot');
  private deviceId = 'boot';
  private sync = new SyncEngine();
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private runtimePersistTimer: ReturnType<typeof setTimeout> | null = null;
  private radarTimer: ReturnType<typeof setInterval> | null = null;
  private radarWarmup: ReturnType<typeof setTimeout> | null = null;
  private toastSeq = 0;
  private toastTimers = new Map<number, ReturnType<typeof setTimeout>>();
  private initStarted = false;
  private dirty = false;
  private runtimeDirty = false;
  private disposed = false;
  private lastVisibilityFlush = 0;

  constructor() {
    this.snapshot = {
      ready: false,
      fatalError: null,
      doc: createBlankDoc(),
      workspaceCode: '',
      deviceId: '',
      appInfo: PLACEHOLDER_INFO,
      sync: {
        status: 'connecting',
        lastSyncAt: null,
        error: null,
        workspaceCode: '',
        deviceId: '',
        broker: SYNC_BROKER,
      },
      timer: defaultTimer(),
      activePlanId: null,
      embeddedAppId: null,
      editLocked: false,
      overviewLayout: defaultOverviewLayout(),
      browser: createBrowserState(),
      browserHistory: [],
      now: Date.now(),
      toasts: [],
      checkingWatchIds: [],
      lastRemoteAt: null,
      awaitingSeed: false,
      pairSuggestion: null,
    };
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): DeckSnapshot => this.snapshot;

  private emit(): void {
    for (const listener of this.listeners) listener();
  }

  private patch(partial: Partial<DeckSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...partial };
    this.emit();
  }

  // ---------------------------------------------------------------- lifecycle

  async init(): Promise<void> {
    if (this.initStarted) return;
    this.initStarted = true;
    try {
      const appInfo = await getAppInfo();
      let stored = await loadStoredWorkspace();
      const runtime = await loadStoredRuntime();
      this.deviceId = runtime?.deviceId || randomHex(6);
      this.hlc = new HLC(this.deviceId);

      let pairSuggestion: string | null = null;
      const hash = typeof window !== 'undefined' ? window.location.hash : '';
      const pairMatch = hash.match(/[#&?]pair=([^&]+)/);
      const pairCode = pairMatch ? formatCode(decodeURIComponent(pairMatch[1])) : '';
      if (pairMatch && typeof window !== 'undefined') {
        try {
          window.history.replaceState(null, '', window.location.pathname + window.location.search);
        } catch {
          // ignore
        }
      }

      let awaitingSeed = false;
      let pairApply: string | null = null;
      if (pairCode && isValidCode(pairCode)) {
        if (!stored) {
          pairApply = pairCode;
        } else if (normalizeCode(stored.workspaceCode) !== normalizeCode(pairCode)) {
          pairSuggestion = pairCode;
        }
      }

      let doc: WorkspaceDoc;
      let workspaceCode: string;
      if (pairApply) {
        workspaceCode = pairApply;
        doc = createBlankDoc();
        awaitingSeed = true;
      } else if (stored && stored.doc && stored.workspaceCode) {
        workspaceCode = formatCode(stored.workspaceCode);
        // Documents saved by 1.0.x have no `apps` collection yet: derive it deterministically.
        doc = upgradeDoc(stored.doc);
      } else {
        workspaceCode = generateWorkspaceCode();
        doc = createSeedDoc(this.hlc, Date.now());
        awaitingSeed = false;
      }

      this.hlc.observeDoc(doc);
      const settings = { ...DEFAULT_SETTINGS, ...doc.settings };
      let timer = validTimer(runtime?.timer) || defaultTimer(settings.focusMin);
      if (!timer.running && timer.remainingSec <= 0) timer.remainingSec = durationFor(timer.mode, settings);

      let activePlanId: string | null = null;
      if (runtime && runtime.activePlanId !== undefined) {
        activePlanId = runtime.activePlanId && isAlive(doc.plan[runtime.activePlanId]) ? runtime.activePlanId : null;
      } else if (Object.keys(doc.plan).length > 0) {
        activePlanId = nextUndonePlan(doc) ?? null;
      }

      const embeddedAppId =
        runtime?.embeddedAppId && isAlive(doc.apps[runtime.embeddedAppId]) ? runtime.embeddedAppId : null;

      this.snapshot = {
        ...this.snapshot,
        ready: true,
        doc,
        workspaceCode,
        deviceId: this.deviceId,
        appInfo,
        timer,
        activePlanId,
        embeddedAppId,
        editLocked: runtime?.editLocked === true,
        overviewLayout: sanitizeOverviewLayout(runtime?.overviewLayout),
        browser: sanitizeBrowserState(runtime?.browser),
        browserHistory: sanitizeBrowserHistory(runtime?.browserHistory),
        now: Date.now(),
        awaitingSeed,
        pairSuggestion,
        sync: { ...this.snapshot.sync, workspaceCode, deviceId: this.deviceId, broker: SYNC_BROKER },
      };
      this.emit();

      soundEngine.configure(settings.sound, settings.volume, settings.quiet);
      await this.persistNow();
      await this.persistRuntimeNow();

      if (typeof window !== 'undefined') {
        window.addEventListener('pointerdown', () => soundEngine.unlock(), { passive: true });
        window.addEventListener('beforeunload', () => {
          void this.flushAll();
        });
        window.addEventListener('pagehide', () => {
          void this.flushAll();
        });
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'hidden') void this.flushAll();
        });
        window.addEventListener('online', () => this.toast('Соединение восстановлено — синхронизируемся', 'info'));
        window.addEventListener('offline', () => this.toast('Нет сети. Изменения сохраняются локально', 'warn'));
      }

      this.connectSync();
      this.tickTimer = setInterval(() => this.tick(), 250);
      this.radarWarmup = setTimeout(() => void this.runDueRadarChecks(), 7000);
      this.radarTimer = setInterval(() => void this.runDueRadarChecks(), 10 * 60 * 1000);
      // If a phase already expired while the app was closed, finish it right away.
      this.tick();
    } catch (err) {
      console.error('Focus Deck init error', err);
      this.patch({ fatalError: err instanceof Error ? err.message : 'Не удалось запустить Focus Deck' });
    }
  }

  private async flushAll(): Promise<void> {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    if (this.runtimePersistTimer) {
      clearTimeout(this.runtimePersistTimer);
      this.runtimePersistTimer = null;
    }
    await Promise.allSettled([this.persistNow(), this.persistRuntimeNow()]);
  }

  private schedulePersist(): void {
    this.dirty = true;
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      void this.persistNow();
    }, 120);
  }

  private async persistNow(): Promise<void> {
    if (!this.snapshot.ready) return;
    this.dirty = false;
    try {
      await saveStoredWorkspace({
        doc: this.snapshot.doc,
        workspaceCode: this.snapshot.workspaceCode,
        savedAt: Date.now(),
      });
    } catch (err) {
      console.warn('Focus Deck: не удалось сохранить рабочее пространство', err);
    }
  }

  private runtimeRecord(): RuntimeState {
    return {
      deviceId: this.deviceId,
      timer: this.snapshot.timer,
      activePlanId: this.snapshot.activePlanId,
      activeLinkId: null,
      embeddedAppId: this.snapshot.embeddedAppId,
      overviewLayout: this.snapshot.overviewLayout,
      editLocked: this.snapshot.editLocked,
      browser: this.snapshot.browser,
      browserHistory: this.snapshot.browserHistory,
    };
  }

  private scheduleRuntimePersist(): void {
    this.runtimeDirty = true;
    if (this.runtimePersistTimer) clearTimeout(this.runtimePersistTimer);
    this.runtimePersistTimer = setTimeout(() => {
      this.runtimePersistTimer = null;
      void this.persistRuntimeNow();
    }, 180);
  }

  private async persistRuntimeNow(): Promise<void> {
    if (!this.snapshot.ready) return;
    this.runtimeDirty = false;
    try {
      await saveStoredRuntime(this.runtimeRecord());
    } catch (err) {
      console.warn('Focus Deck: не удалось сохранить локальное состояние', err);
    }
  }

  // --------------------------------------------------------------------- sync

  private connectSync(): void {
    const code = this.snapshot.workspaceCode;
    this.patch({
      sync: {
        ...this.snapshot.sync,
        status: 'connecting',
        error: null,
        workspaceCode: code,
        deviceId: this.deviceId,
      },
      awaitingSeed: this.snapshot.awaitingSeed,
    });
    if (typeof window !== 'undefined' && window.focusDeck) {
      void window.focusDeck.setWorkspaceCode(code).catch(() => undefined);
    }
    this.sync.connect(code, this.deviceId, {
      getDoc: () => this.snapshot.doc,
      onRemote: (remote) => this.handleRemoteDoc(remote),
      onNoRemote: () => this.handleNoRemote(),
      onStatus: (status, error) => this.handleSyncStatus(status, error),
    });
  }

  private handleSyncStatus(status: EngineStatus, error?: string | null): void {
    const prev = this.snapshot.sync;
    this.patch({
      sync: {
        ...prev,
        status,
        error: error ?? (status === 'error' ? prev.error : null),
        lastSyncAt: status === 'synced' ? Date.now() : prev.lastSyncAt,
      },
    });
  }

  private applyDocFromMerge(next: WorkspaceDoc, extra: Partial<DeckSnapshot> = {}): void {
    const prevSettings = this.snapshot.doc.settings;
    const nextSettings = { ...DEFAULT_SETTINGS, ...next.settings };
    let timer = this.snapshot.timer;
    if (!timer.running) {
      const oldDur = durationFor(timer.mode, { ...DEFAULT_SETTINGS, ...prevSettings });
      const newDur = durationFor(timer.mode, nextSettings);
      if (timer.remainingSec === oldDur || timer.remainingSec > newDur) {
        timer = { ...timer, remainingSec: newDur };
      }
    }
    const prevEmbedded = this.snapshot.embeddedAppId;
    const embeddedAppId =
      prevEmbedded && next.apps && isAlive(next.apps[prevEmbedded]) ? prevEmbedded : null;
    this.snapshot = { ...this.snapshot, doc: next, timer, embeddedAppId, ...extra };
    if (prevEmbedded !== embeddedAppId) this.scheduleRuntimePersist();
    const audioChanged =
      prevSettings.sound !== nextSettings.sound ||
      prevSettings.volume !== nextSettings.volume ||
      prevSettings.quiet !== nextSettings.quiet;
    if (audioChanged) soundEngine.configure(nextSettings.sound, nextSettings.volume, nextSettings.quiet);
    if (nextSettings.quiet && this.snapshot.toasts.length) this.clearToasts();
    this.emit();
  }

  private handleRemoteDoc(remote: WorkspaceDoc): { localChanged: boolean; needPublish: boolean } {
    this.hlc.observeDoc(remote);
    const local = this.snapshot.doc;
    const result = mergeDocs(local, remote);
    if (result.localChanged) {
      this.applyDocFromMerge(result.doc, {
        awaitingSeed: false,
        lastRemoteAt: Date.now(),
      });
      this.schedulePersist();
      this.scheduleRuntimePersist();
    } else if (this.snapshot.awaitingSeed) {
      this.patch({ awaitingSeed: false });
    }
    return { localChanged: result.localChanged, needPublish: result.remoteChanged };
  }

  private handleNoRemote(): void {
    if (this.snapshot.awaitingSeed) {
      const seeded = createSeedDoc(this.hlc, Date.now());
      this.applyDocFromMerge(seeded, { awaitingSeed: false });
      const active = nextUndonePlan(seeded);
      this.snapshot = {
        ...this.snapshot,
        activePlanId: active,
        embeddedAppId: null,
        timer: { ...this.snapshot.timer, remainingSec: durationFor(this.snapshot.timer.mode, seeded.settings) },
      };
      this.emit();
      this.schedulePersist();
      this.scheduleRuntimePersist();
    }
  }

  // ------------------------------------------------------------------ mutation

  private stamp(): Stamp {
    return this.hlc.next();
  }

  private mutate(fn: (draft: WorkspaceDoc) => void | boolean, options: { toast?: string; tone?: ToastTone } = {}): void {
    if (!this.snapshot.ready) return;
    const draft = structuredClone(this.snapshot.doc);
    if (fn(draft) === false) return;
    this.hlc.observeDoc(draft);
    const prevEmbedded = this.snapshot.embeddedAppId;
    const embeddedAppId = prevEmbedded && draft.apps && isAlive(draft.apps[prevEmbedded]) ? prevEmbedded : null;
    this.snapshot = { ...this.snapshot, doc: draft, embeddedAppId };
    if (prevEmbedded !== embeddedAppId) this.scheduleRuntimePersist();
    this.emit();
    this.schedulePersist();
    this.sync.notifyLocalChange();
    if (options.toast) this.toast(options.toast, options.tone || 'success');
  }

  // ------------------------------------------------------------------- toasts

  toast(message: string, tone: ToastTone = 'info'): void {
    if (this.snapshot.doc.settings.quiet && tone !== 'warn') return;
    const id = ++this.toastSeq;
    const toast: ToastMessage = { id, message, tone };
    this.patch({ toasts: [...this.snapshot.toasts, toast].slice(-4) });
    const timer = setTimeout(() => {
      this.toastTimers.delete(id);
      this.patch({ toasts: this.snapshot.toasts.filter((t) => t.id !== id) });
    }, tone === 'warn' ? 4600 : 3200);
    this.toastTimers.set(id, timer);
  }

  private clearToasts(): void {
    for (const timer of this.toastTimers.values()) clearTimeout(timer);
    this.toastTimers.clear();
    this.snapshot = { ...this.snapshot, toasts: [] };
  }

  dismissToast(id: number): void {
    const timer = this.toastTimers.get(id);
    if (timer) clearTimeout(timer);
    this.toastTimers.delete(id);
    this.patch({ toasts: this.snapshot.toasts.filter((t) => t.id !== id) });
  }

  dismissPairSuggestion(): void {
    this.patch({ pairSuggestion: null });
  }

  // ----------------------------------------------------------------- settings

  updateSettings(patch: Partial<Omit<Settings, '_m'>>): void {
    const prevSettings = { ...DEFAULT_SETTINGS, ...this.snapshot.doc.settings };
    this.mutate((draft) => {
      const stamp = this.stamp();
      setFields(draft.settings, patch as Record<string, unknown>, stamp);
    });
    const nextSettings = { ...DEFAULT_SETTINGS, ...this.snapshot.doc.settings };
    let timer = this.snapshot.timer;
    if (!timer.running) {
      const oldDur = durationFor(timer.mode, prevSettings);
      const newDur = durationFor(timer.mode, nextSettings);
      if (timer.remainingSec === oldDur || timer.remainingSec > newDur) {
        timer = { ...timer, remainingSec: newDur };
      }
    }
    if (nextSettings.quiet && this.snapshot.toasts.length) this.clearToasts();
    this.snapshot = { ...this.snapshot, timer };
    soundEngine.configure(nextSettings.sound, nextSettings.volume, nextSettings.quiet);
    this.emit();
    this.scheduleRuntimePersist();
  }

  toggleQuiet(): void {
    this.updateSettings({ quiet: !this.snapshot.doc.settings.quiet });
  }

  setSound(sound: SoundId): void {
    soundEngine.unlock();
    this.updateSettings({ sound });
  }

  setVolume(volume: number): void {
    this.updateSettings({ volume: Math.min(1, Math.max(0, volume)) });
  }

  // -------------------------------------------------------------------- timer

  private tick(): void {
    if (!this.snapshot.ready) return;
    const now = Date.now();
    const timer = this.snapshot.timer;
    if (timer.running && timer.endsAt && now >= timer.endsAt) {
      this.completePhase();
      return;
    }
    let nextTimer = timer;
    if (timer.running && timer.endsAt) {
      const remaining = Math.max(0, Math.ceil((timer.endsAt - now) / 1000));
      if (remaining !== timer.remainingSec) nextTimer = { ...timer, remainingSec: remaining };
    }
    const secondChanged = Math.floor(now / 1000) !== Math.floor(this.snapshot.now / 1000);
    if (secondChanged || nextTimer !== timer) {
      this.snapshot = { ...this.snapshot, now, timer: nextTimer };
      this.emit();
    }
  }

  startTimer(): void {
    if (!this.snapshot.ready) return;
    const timer = this.snapshot.timer;
    if (timer.running) return;
    const settings = { ...DEFAULT_SETTINGS, ...this.snapshot.doc.settings };
    const remaining = timer.remainingSec > 0 ? timer.remainingSec : durationFor(timer.mode, settings);
    const now = Date.now();
    soundEngine.unlock();
    this.snapshot = {
      ...this.snapshot,
      now,
      timer: {
        ...timer,
        running: true,
        endsAt: now + remaining * 1000,
        remainingSec: remaining,
        startedAt: timer.startedAt ?? now,
      },
    };
    this.emit();
    this.scheduleRuntimePersist();
  }

  pauseTimer(): void {
    const timer = this.snapshot.timer;
    if (!timer.running) return;
    const now = Date.now();
    const remaining = Math.max(1, Math.ceil(((timer.endsAt || now) - now) / 1000));
    this.snapshot = { ...this.snapshot, now, timer: { ...timer, running: false, endsAt: null, remainingSec: remaining } };
    this.emit();
    this.scheduleRuntimePersist();
  }

  resetTimer(): void {
    const settings = { ...DEFAULT_SETTINGS, ...this.snapshot.doc.settings };
    const timer = this.snapshot.timer;
    this.snapshot = {
      ...this.snapshot,
      timer: { ...timer, running: false, endsAt: null, remainingSec: durationFor(timer.mode, settings), startedAt: null },
    };
    this.emit();
    this.scheduleRuntimePersist();
  }

  setTimerMode(mode: TimerMode): void {
    const settings = { ...DEFAULT_SETTINGS, ...this.snapshot.doc.settings };
    this.snapshot = {
      ...this.snapshot,
      timer: {
        ...this.snapshot.timer,
        mode,
        running: false,
        endsAt: null,
        remainingSec: durationFor(mode, settings),
        startedAt: null,
      },
    };
    this.emit();
    this.scheduleRuntimePersist();
  }

  skipTimer(): void {
    const settings = { ...DEFAULT_SETTINGS, ...this.snapshot.doc.settings };
    const timer = this.snapshot.timer;
    const cycle = Math.max(1, Math.round(settings.sessionsBeforeLongBreak));
    let nextMode: TimerMode = 'focus';
    if (timer.mode === 'focus') {
      nextMode = (timer.round + 1) % cycle === 0 ? 'longBreak' : 'break';
    }
    this.snapshot = {
      ...this.snapshot,
      timer: {
        ...timer,
        mode: nextMode,
        running: false,
        endsAt: null,
        remainingSec: durationFor(nextMode, settings),
        startedAt: null,
      },
    };
    this.emit();
    this.scheduleRuntimePersist();
  }

  setActivePlan(id: string | null): void {
    const valid = id && isAlive(this.snapshot.doc.plan[id]) ? id : null;
    this.snapshot = { ...this.snapshot, activePlanId: valid };
    this.emit();
    this.scheduleRuntimePersist();
  }

  private completePhase(): void {
    const timer = this.snapshot.timer;
    const doneMode = timer.mode;
    const now = Date.now();
    const prevSettings = { ...DEFAULT_SETTINGS, ...this.snapshot.doc.settings };
    let nextRound = timer.round;
    let nextMode: TimerMode = 'focus';
    let autoStart = false;
    let newActivePlanId = this.snapshot.activePlanId;
    let activeTaskBecameDone = false;

    if (doneMode === 'focus') {
      const minutes = Math.max(1, Math.round(prevSettings.focusMin));
      const activePlan = newActivePlanId && isAlive(this.snapshot.doc.plan[newActivePlanId]) ? this.snapshot.doc.plan[newActivePlanId] : undefined;
      const linked = activePlan?.linkId && isAlive(this.snapshot.doc.links[activePlan.linkId]) ? this.snapshot.doc.links[activePlan.linkId] : undefined;
      const label = activePlan?.title || 'Свободный фокус';
      const sessionId = uid('ses');
      this.mutate((draft) => {
        const stamp = this.stamp();
        const session = {
          id: sessionId,
          startedAt: timer.startedAt || now - minutes * 60_000,
          endedAt: now,
          minutes,
          label,
          domain: linked?.domain || '',
          topic: linked?.topic || 'Другое',
          ...(linked ? { linkId: linked.id, linkTitle: linked.title } : {}),
          ...(activePlan ? { planId: activePlan.id } : {}),
          _m: {} as Record<string, Stamp>,
        };
        for (const key of Object.keys(session)) if (key !== '_m' && key !== 'id') session._m[key] = stamp;
        draft.sessions[sessionId] = session;
        if (activePlan) {
          const p = draft.plan[activePlan.id];
          if (isAlive(p)) {
            const donePomodoros = (p.donePomodoros || 0) + 1;
            const done = donePomodoros >= Math.max(1, p.pomodoros);
            setFields(p, { donePomodoros, done, updatedAt: now }, stamp);
            if (done) {
              activeTaskBecameDone = true;
              newActivePlanId = nextUndonePlan(draft, activePlan.id);
            }
          }
        }
      });
      nextRound = timer.round + 1;
      const cycle = Math.max(1, Math.round(prevSettings.sessionsBeforeLongBreak));
      nextMode = nextRound % cycle === 0 ? 'longBreak' : 'break';
      autoStart = !!prevSettings.autoStartBreaks;
      if (!prevSettings.quiet) soundEngine.chime();
      if (activeTaskBecameDone) {
        this.toast(`Задача выполнена · ${minutes} мин в фокусе`, 'success');
      } else {
        this.toast(`Сессия завершена · ${minutes} мин фокуса`, 'success');
      }
    } else {
      nextMode = 'focus';
      autoStart = !!prevSettings.autoStartFocus;
      if (!prevSettings.quiet) soundEngine.chime();
      this.toast('Перерыв завершён — можно возвращаться к фокусу', 'info');
    }

    const settings = { ...DEFAULT_SETTINGS, ...this.snapshot.doc.settings };
    const nextDuration = durationFor(nextMode, settings);
    this.snapshot = {
      ...this.snapshot,
      now,
      activePlanId: newActivePlanId,
      timer: {
        mode: nextMode,
        running: autoStart,
        endsAt: autoStart ? now + nextDuration * 1000 : null,
        remainingSec: nextDuration,
        round: doneMode === 'focus' ? nextRound : timer.round,
        startedAt: autoStart ? now : null,
      },
    };
    this.emit();
    this.scheduleRuntimePersist();
  }

  // -------------------------------------------------------------------- links

  addLink(input: {
    url: string;
    title?: string;
    status?: LinkStatus;
    tags?: string[];
    notes?: string;
    progress?: number;
    topic?: string;
  }): string | null {
    if (!this.editable()) return null;
    const url = normalizeUrl(input.url);
    if (!isValidHttpUrl(url)) {
      this.toast('Нужна корректная ссылка: https://…', 'warn');
      return null;
    }
    const id = uid('lnk');
    const now = Date.now();
    const stamp = this.stamp();
    const domain = domainOf(url);
    const status = input.status || 'queued';
    const progress = Math.min(100, Math.max(0, Math.round(input.progress ?? (status === 'done' ? 100 : 0))));
    const link: LinkItem = {
      id,
      url,
      title: (input.title || '').trim() || titleFromUrl(url),
      domain,
      status,
      tags: normalizeTags(input.tags || []),
      notes: (input.notes || '').trim(),
      progress,
      topic: (input.topic || 'Другое').trim() || 'Другое',
      createdAt: now,
      updatedAt: now,
      openCount: 0,
      _m: {},
    };
    link._m = {};
    setFields(
      link,
      {
        url: link.url,
        title: link.title,
        domain: link.domain,
        status: link.status,
        tags: link.tags,
        notes: link.notes,
        progress: link.progress,
        topic: link.topic,
        createdAt: now,
        updatedAt: now,
        openCount: 0,
      },
      stamp,
    );
    this.mutate((draft) => {
      draft.links[id] = link;
    });
    this.toast('Ссылка добавлена в трекер', 'success');
    return id;
  }

  updateLink(
    id: string,
    patch: Partial<Pick<LinkItem, 'url' | 'title' | 'status' | 'tags' | 'notes' | 'progress' | 'topic'>>,
    options: { toast?: string } = {},
  ): boolean {
    if (!this.editable()) return false;
    const current = this.snapshot.doc.links[id];
    if (!isAlive(current)) return false;
    if (patch.url !== undefined && !isValidHttpUrl(patch.url)) {
      this.toast('Нужна корректная ссылка: https://…', 'warn');
      return false;
    }
    this.mutate((draft) => {
      const link = draft.links[id];
      if (!isAlive(link)) return false;
      const candidate: Record<string, unknown> = {};
      if (patch.url !== undefined) {
        candidate.url = normalizeUrl(patch.url);
        candidate.domain = domainOf(candidate.url as string);
      }
      if (patch.title !== undefined) candidate.title = patch.title.trim() || titleFromUrl((candidate.url as string) || link.url);
      if (patch.tags !== undefined) candidate.tags = normalizeTags(patch.tags);
      if (patch.notes !== undefined) candidate.notes = patch.notes.trim();
      if (patch.progress !== undefined) candidate.progress = Math.min(100, Math.max(0, Math.round(patch.progress)));
      if (patch.status !== undefined) {
        candidate.status = patch.status;
        if (patch.status === 'done' && patch.progress === undefined && link.progress < 100) candidate.progress = 100;
      }
      const fields = changedFields(link, candidate);
      if (Object.keys(fields).length === 0) return false;
      fields.updatedAt = Date.now();
      setFields(link, fields, this.stamp());
      return true;
    });
    if (options.toast) this.toast(options.toast, 'success');
    return true;
  }

  deleteLink(id: string): void {
    if (!this.editable()) return;
    const link = this.snapshot.doc.links[id];
    if (!isAlive(link)) return;
    this.mutate(
      (draft) => {
        const stamp = this.stamp();
        const target = draft.links[id];
        target._x = stamp;
        target._m = {};
        // Detach plan items, but keep historical session labels.
        for (const item of Object.values(draft.plan)) {
          if (isAlive(item) && item.linkId === id) {
            setFields(item, { linkId: undefined }, stamp);
          }
        }
      },
      { toast: 'Ссылка удалена', tone: 'info' },
    );
  }

  openLink(id: string): void {
    const link = this.snapshot.doc.links[id];
    if (!isAlive(link)) return;
    const now = Date.now();
    this.mutate((draft) => {
      const target = draft.links[id];
      if (!isAlive(target)) return;
      setFields(target, { openCount: (target.openCount || 0) + 1, lastOpenedAt: now }, this.stamp());
    });
    void bridgeOpenExternal(link.url).catch(() => this.toast('Не удалось открыть ссылку', 'warn'));
  }

  // ----------------------------------------------------------- connected apps

  /** Adds a connected app (or returns the existing one with the same name or URL). */
  addApp(input: { name: string; url: string }): string | null {
    if (!this.editable()) return null;
    const name = input.name.trim().slice(0, 60);
    const url = normalizeAppUrl(input.url);
    if (!name) {
      this.toast('Укажите название приложения', 'warn');
      return null;
    }
    if (!isValidHttpUrl(url)) {
      this.toast('Ссылка должна начинаться с http:// или https://', 'warn');
      return null;
    }
    const existing = Object.values(this.snapshot.doc.apps)
      .filter(isAlive)
      .find((a) => a.url === url || a.name.toLowerCase() === name.toLowerCase());
    if (existing) {
      this.toast(`«${existing.name}» уже подключено — открываю`, 'info');
      return existing.id;
    }
    const id = uid('app');
    const now = Date.now();
    const app: ExternalAppItem = { id, name, url, createdAt: now, updatedAt: now, _m: {} };
    setFields(app, { name, url, createdAt: now, updatedAt: now }, this.stamp());
    let added = false;
    this.mutate((draft) => {
      if (!draft.apps) draft.apps = {};
      draft.apps[id] = app;
      added = true;
    });
    if (!added) return null;
    this.toast(`Приложение «${name}» подключено`, 'success');
    return id;
  }

  updateApp(id: string, patch: { name?: string; url?: string }): boolean {
    if (!this.editable()) return false;
    const current = this.snapshot.doc.apps[id];
    if (!isAlive(current)) return false;
    const candidate: Record<string, unknown> = {};
    if (patch.name !== undefined) {
      const name = patch.name.trim().slice(0, 60);
      if (!name) {
        this.toast('Укажите название приложения', 'warn');
        return false;
      }
      candidate.name = name;
    }
    if (patch.url !== undefined) {
      const url = normalizeAppUrl(patch.url);
      if (!isValidHttpUrl(url)) {
        this.toast('Ссылка должна начинаться с http:// или https://', 'warn');
        return false;
      }
      candidate.url = url;
    }
    let changed = false;
    this.mutate((draft) => {
      const app = draft.apps?.[id];
      if (!isAlive(app)) return false;
      const fields = changedFields(app, candidate);
      if (Object.keys(fields).length === 0) return false;
      const stamp = this.stamp();
      fields.updatedAt = Date.now();
      setFields(app, fields, stamp);
      // Keep the legacy 1.0.x field in sync so older clients still show the right app.
      if (id === DEFAULT_APP_ID) {
        setFields(draft.settings, { externalApp: { name: app.name, url: app.url } }, stamp);
      }
      changed = true;
    });
    return changed;
  }

  removeApp(id: string): void {
    if (!this.editable()) return;
    const app = this.snapshot.doc.apps[id];
    if (!isAlive(app)) return;
    this.mutate(
      (draft) => {
        const target = draft.apps[id];
        if (!isAlive(target)) return false;
        const stamp = this.stamp();
        target._x = stamp;
        target._m = {};
      },
      { toast: `Приложение «${app.name}» отключено`, tone: 'info' },
    );
  }

  /** Opens a connected app inside the embedded window (desktop <webview> / web iframe). */
  openEmbeddedApp(id: string): boolean {
    const app = this.snapshot.doc.apps[id];
    if (!isAlive(app)) return false;
    if (!isValidHttpUrl(app.url)) {
      this.toast('У приложения некорректная ссылка — исправьте её в форме выше', 'warn');
      return false;
    }
    this.snapshot = { ...this.snapshot, embeddedAppId: id };
    this.emit();
    this.scheduleRuntimePersist();
    const now = Date.now();
    this.mutate((draft) => {
      const target = draft.apps[id];
      if (!isAlive(target)) return false;
      setFields(target, { lastOpenedAt: now }, this.stamp());
    });
    return true;
  }

  closeEmbeddedApp(): void {
    if (this.snapshot.embeddedAppId === null) return;
    this.snapshot = { ...this.snapshot, embeddedAppId: null };
    this.emit();
    this.scheduleRuntimePersist();
  }

  // ------------------------------------------------------- edit lock & layout

  /** Content edits are refused while the edit lock is closed. */
  private editable(): boolean {
    if (!this.snapshot.editLocked) return true;
    this.toast('Замок правки закрыт — откройте его в верхней панели, чтобы изменять', 'warn');
    return false;
  }

  toggleEditLock(): void {
    this.setEditLocked(!this.snapshot.editLocked);
  }

  setEditLocked(locked: boolean): void {
    if (this.snapshot.editLocked === locked) return;
    this.snapshot = { ...this.snapshot, editLocked: locked };
    this.emit();
    this.scheduleRuntimePersist();
    this.toast(
      locked
        ? 'Замок правки закрыт: карточки и данные защищены от случайных изменений'
        : 'Замок правки открыт: можно двигать карточки, менять размер и редактировать',
      locked ? 'success' : 'info',
    );
  }

  private commitOverviewLayout(next: OverviewLayout): void {
    if (JSON.stringify(next) === JSON.stringify(this.snapshot.overviewLayout)) return;
    this.snapshot = { ...this.snapshot, overviewLayout: next };
    this.emit();
    this.scheduleRuntimePersist();
  }

  /** Changes a card's width (columns) and/or minimum height. Blocked while the edit lock is closed. */
  resizeOverviewCard(id: OverviewCardId, patch: { cols?: number; minH?: number }): void {
    if (this.snapshot.editLocked) return;
    this.commitOverviewLayout(resizeOverviewCard(this.snapshot.overviewLayout, id, patch));
  }

  /** Moves a card into the slot of `targetId` (null → to the end). Blocked while the edit lock is closed. */
  moveOverviewCard(id: OverviewCardId, targetId: OverviewCardId | null): void {
    if (this.snapshot.editLocked) return;
    this.commitOverviewLayout(moveOverviewCard(this.snapshot.overviewLayout, id, targetId));
  }

  /** Keyboard reorder: swaps a card with its neighbour. Blocked while the edit lock is closed. */
  shiftOverviewCard(id: OverviewCardId, delta: -1 | 1): void {
    if (this.snapshot.editLocked) return;
    this.commitOverviewLayout(shiftOverviewCard(this.snapshot.overviewLayout, id, delta));
  }

  resetOverviewCard(id: OverviewCardId): void {
    if (!this.editable()) return;
    this.commitOverviewLayout(resetOverviewCard(this.snapshot.overviewLayout, id));
  }

  resetOverviewLayout(): void {
    if (!this.editable()) return;
    this.commitOverviewLayout(defaultOverviewLayout());
    this.toast('Раскладка карточек сброшена', 'info');
  }

  // ------------------------------------------------------------ built-in browser

  /** Opens the built-in browser window; with a URL it also navigates there. */
  openBrowser(rawUrl?: string | null): boolean {
    if (rawUrl) return this.navigateBrowser(rawUrl);
    const current = this.snapshot.browser;
    const next: BrowserState = { ...current, open: true };
    // Resume the last page if the view lost its load target (e.g. restored from runtime).
    if (next.url && !next.target) {
      next.target = next.url;
      next.navSeq = current.navSeq + 1;
      next.landed = false;
    }
    this.snapshot = { ...this.snapshot, browser: next };
    this.emit();
    this.scheduleRuntimePersist();
    return true;
  }

  closeBrowser(): void {
    if (!this.snapshot.browser.open) return;
    this.snapshot = { ...this.snapshot, browser: { ...this.snapshot.browser, open: false } };
    this.emit();
    this.scheduleRuntimePersist();
  }

  /** Shows the browser start page (recents) while keeping the navigation stack for Back/Forward. */
  goBrowserHome(): void {
    const current = this.snapshot.browser;
    if (!current.open && !current.target && current.url === null) return;
    this.snapshot = {
      ...this.snapshot,
      browser: { ...current, open: true, home: current.stack.length > 0, target: null, url: null, title: '', landed: true },
    };
    this.emit();
    this.scheduleRuntimePersist();
  }

  /**
   * Address-bar navigation: validates the URL, asks the view to load it and records the page
   * in the local history (device-only, never synced).
   */
  navigateBrowser(rawUrl: string): boolean {
    const prepared = prepareBrowserUrl(rawUrl);
    if (!prepared.ok) {
      this.toast(prepared.error, 'warn');
      return false;
    }
    const url = prepared.url;
    const current = this.snapshot.browser;
    const stacked = syncBrowserStack({ stack: current.stack, index: current.index }, url);
    const title = titleFromUrl(url);
    const history = pushBrowserVisit(this.snapshot.browserHistory, url, title);
    this.snapshot = {
      ...this.snapshot,
      browser: {
        ...current,
        open: true,
        target: url,
        navSeq: current.navSeq + 1,
        url,
        title,
        stack: stacked.stack,
        index: stacked.index,
        landed: false,
        home: false,
      },
      browserHistory: history,
    };
    this.emit();
    this.scheduleRuntimePersist();
    return true;
  }

  /**
   * Called by the browser view when the embedded page navigates by itself (link click, redirect,
   * in-page navigation, webview back/forward). Never touches `target`, so the view is not reloaded.
   */
  syncBrowserLocation(url: string, title?: string): void {
    if (!isValidHttpUrl(url)) return;
    const current = this.snapshot.browser;
    // The first location reported for an explicit load replaces the requested URL when they differ
    // (server redirect), so "back" never bounces through the redirect again. Every later self-reported
    // navigation (link click, in-page jump) is pushed onto the stack as usual.
    const stackBase = { stack: current.stack, index: current.index };
    const firstLoad =
      !current.landed &&
      !!current.target &&
      current.index >= 0 &&
      current.stack[current.index] === current.target &&
      current.target !== url;
    if (firstLoad) {
      const replaced = [...current.stack];
      replaced[current.index] = url;
      stackBase.stack = replaced;
    }
    const stacked = syncBrowserStack(stackBase, url);
    const cleanTitle = typeof title === 'string' ? title.replace(/\s+/g, ' ').trim().slice(0, 160) : '';
    const nextTitle = cleanTitle || (current.url === url ? current.title : titleFromUrl(url));
    const stackChanged =
      stacked.index !== current.index ||
      stacked.stack.length !== current.stack.length ||
      stacked.stack[stacked.index] !== current.stack[current.index];
    let changed = false;
    if (current.url !== url || current.title !== nextTitle || stackChanged || !current.landed) {
      this.snapshot = {
        ...this.snapshot,
        browser: { ...current, url, title: nextTitle, stack: stacked.stack, index: stacked.index, landed: true, home: false },
      };
      changed = true;
    }
    // A redirected address never became a real page: drop it from recents unless it is still on the stack.
    if (firstLoad && current.target && !stacked.stack.includes(current.target)) {
      const cleaned = removeBrowserVisit(this.snapshot.browserHistory, current.target);
      if (cleaned.length !== this.snapshot.browserHistory.length) {
        this.snapshot = { ...this.snapshot, browserHistory: cleaned };
        changed = true;
      }
    }
    if (this.recordBrowserVisitInternal(url, cleanTitle)) changed = true;
    if (changed) {
      this.emit();
      this.scheduleRuntimePersist();
    }
  }

  /**
   * Records a visited page in the local browser history: newest first, deduplicated by URL.
   * Returns true when the stored history actually changed.
   */
  private recordBrowserVisitInternal(url: string, title?: string): boolean {
    if (!isValidHttpUrl(url)) return false;
    const history = this.snapshot.browserHistory;
    const top = history[0];
    const clean = typeof title === 'string' && title.trim() ? title.replace(/\s+/g, ' ').trim().slice(0, 160) : '';
    if (top && top.url === url) {
      if (!clean || clean === top.title) return false;
      this.snapshot = {
        ...this.snapshot,
        browserHistory: history.map((entry, index) => (index === 0 ? { ...entry, title: clean } : entry)),
      };
      return true;
    }
    const entryTitle = clean || titleFromUrl(url);
    this.snapshot = { ...this.snapshot, browserHistory: pushBrowserVisit(history, url, entryTitle) };
    return true;
  }

  removeBrowserHistory(url: string): void {
    const next = removeBrowserVisit(this.snapshot.browserHistory, url);
    if (next.length === this.snapshot.browserHistory.length) return;
    this.snapshot = { ...this.snapshot, browserHistory: next };
    this.emit();
    this.scheduleRuntimePersist();
  }

  clearBrowserHistory(): void {
    if (this.snapshot.browserHistory.length === 0) return;
    this.snapshot = { ...this.snapshot, browserHistory: [] };
    this.emit();
    this.scheduleRuntimePersist();
    this.toast('История браузера очищена', 'info');
  }

  /** Steps through the browser's own navigation stack (used for Back/Forward on desktop and web alike). */
  stepBrowserHistory(delta: -1 | 1): boolean {
    const current = this.snapshot.browser;
    // From the start page, Back returns to the last visited page; there is nothing ahead of it.
    if (current.home) {
      if (delta > 0 || current.stack.length === 0) return false;
      const index = Math.min(current.stack.length - 1, Math.max(0, current.index));
      const url = current.stack[index];
      if (!url) return false;
      const existing = this.snapshot.browserHistory.find((entry) => entry.url === url);
      const title = existing?.title || titleFromUrl(url);
      this.snapshot = {
        ...this.snapshot,
        browser: { ...current, home: false, target: url, navSeq: current.navSeq + 1, url, title, index, landed: false },
        browserHistory: pushBrowserVisit(this.snapshot.browserHistory, url, title),
      };
      this.emit();
      this.scheduleRuntimePersist();
      return true;
    }
    const stepped = stepBrowserStack({ stack: current.stack, index: current.index }, delta);
    if (!stepped) return false;
    const existing = this.snapshot.browserHistory.find((entry) => entry.url === stepped.url);
    const title = existing?.title || titleFromUrl(stepped.url);
    const history = pushBrowserVisit(this.snapshot.browserHistory, stepped.url, title);
    this.snapshot = {
      ...this.snapshot,
      browser: {
        ...current,
        target: stepped.url,
        navSeq: current.navSeq + 1,
        url: stepped.url,
        title,
        stack: stepped.stack,
        index: stepped.index,
        landed: false,
      },
      browserHistory: history,
    };
    this.emit();
    this.scheduleRuntimePersist();
    return true;
  }

  /** Force-remounts the embedded view at the current URL (web reload, and fallback after a load error). */
  reloadBrowser(): void {
    const current = this.snapshot.browser;
    const url = current.url || current.target;
    if (!url) return;
    this.snapshot = { ...this.snapshot, browser: { ...current, home: false, target: url, url, navSeq: current.navSeq + 1, landed: false } };
    this.emit();
    this.scheduleRuntimePersist();
  }

  /** Desktop tray/hotkey commands. */
  handleDesktopCommand(command: DesktopCommand): void {
    if (command === 'timer-toggle') this.toggleTimer();
    else if (command === 'timer-reset') this.resetTimer();
  }

  toggleTimer(): void {
    if (this.snapshot.timer.running) this.pauseTimer();
    else this.startTimer();
  }

  /** Bulk-adds links imported from a browser bookmarks file, skipping duplicates. */
  importBookmarks(items: ParsedBookmark[]): { added: number; skipped: number } {
    if (!this.snapshot.ready || items.length === 0) return { added: 0, skipped: 0 };
    if (!this.editable()) return { added: 0, skipped: 0 };
    const seen = new Set<string>();
    for (const link of Object.values(this.snapshot.doc.links)) {
      if (isAlive(link)) seen.add(link.url);
    }
    const now = Date.now();
    const fresh: LinkItem[] = [];
    let skipped = 0;
    for (const item of items) {
      const url = normalizeUrl(item.url);
      if (!isValidHttpUrl(url) || seen.has(url)) {
        skipped += 1;
        continue;
      }
      seen.add(url);
      const id = uid('lnk');
      const link: LinkItem = {
        id,
        url,
        title: (item.title || '').trim().slice(0, 140) || titleFromUrl(url),
        domain: domainOf(url),
        status: 'queued',
        tags: normalizeTags(item.tags || []),
        notes: item.folder ? `Из папки «${item.folder}»` : '',
        progress: 0,
        topic: TOPICS.includes(item.topic as (typeof TOPICS)[number]) ? item.topic : 'Другое',
        createdAt: item.addedAt && item.addedAt <= now ? item.addedAt : now,
        updatedAt: now,
        openCount: 0,
        _m: {},
      };
      setFields(
        link,
        {
          url: link.url,
          title: link.title,
          domain: link.domain,
          status: link.status,
          tags: link.tags,
          notes: link.notes,
          progress: link.progress,
          topic: link.topic,
          createdAt: link.createdAt,
          updatedAt: link.updatedAt,
          openCount: 0,
        },
        this.stamp(),
      );
      fresh.push(link);
    }
    if (fresh.length === 0) return { added: 0, skipped };
    this.mutate((draft) => {
      for (const link of fresh) draft.links[link.id] = link;
    });
    this.toast(
      fresh.length === 1 ? 'Импортирована 1 закладка' : `Импортировано закладок: ${fresh.length}`,
      'success',
    );
    return { added: fresh.length, skipped };
  }

  // -------------------------------------------------------------------- finds

  saveFind(
    input: { url: string; title?: string; comment: string; tags: string[]; related: string[]; topic: string },
    id?: string,
  ): string | null {
    if (!this.editable()) return null;
    const url = normalizeUrl(input.url);
    if (!isValidHttpUrl(url)) {
      this.toast('Нужна корректная ссылка: https://…', 'warn');
      return null;
    }
    const now = Date.now();
    const findId = id || uid('fnd');
    const related = Array.from(new Set(input.related.filter((r) => r !== findId && isAlive(this.snapshot.doc.finds[r]))));
    let previousRelated: string[] = [];
    if (id) {
      const prev = this.snapshot.doc.finds[id];
      if (!isAlive(prev)) return null;
      previousRelated = prev.related || [];
    }
    this.mutate((draft) => {
      const existing = id ? draft.finds[findId] : undefined;
      if (id && !isAlive(existing)) return false;
      const stamp = this.stamp();
      const candidate = {
        url,
        title: (input.title || '').trim() || titleFromUrl(url),
        domain: domainOf(url),
        comment: input.comment.trim(),
        tags: normalizeTags(input.tags),
        related,
        topic: (input.topic || 'Другое').trim() || 'Другое',
      };
      let touched = false;
      if (existing) {
        // Only fields that really changed get a fresh stamp, so concurrent edits
        // to other fields on another device survive this save.
        const changed = changedFields(existing, candidate);
        if (Object.keys(changed).length > 0) {
          changed.updatedAt = now;
          setFields(existing, changed, stamp);
          touched = true;
        }
      } else {
        const base: FindItem = { id: findId, ...candidate, createdAt: now, updatedAt: now, _m: {} };
        setFields(base, { ...candidate, createdAt: now, updatedAt: now }, stamp);
        draft.finds[findId] = base;
        touched = true;
      }

      // Keep connections symmetric: add/remove this find from related cards.
      const touchedIds = new Set<string>([...previousRelated, ...related]);
      for (const otherId of touchedIds) {
        if (otherId === findId) continue;
        const other = draft.finds[otherId];
        if (!isAlive(other)) continue;
        const current = other.related || [];
        const shouldContain = related.includes(otherId);
        const contains = current.includes(findId);
        if (shouldContain && !contains) {
          setFields(other, { related: [...current, findId] }, this.stamp());
          touched = true;
        } else if (!shouldContain && contains) {
          setFields(other, { related: current.filter((r) => r !== findId) }, this.stamp());
          touched = true;
        }
      }
      return touched;
    });
    this.toast(id ? 'Находка обновлена' : 'Находка добавлена в архив', 'success');
    return findId;
  }

  deleteFind(id: string): void {
    if (!this.editable()) return;
    const find = this.snapshot.doc.finds[id];
    if (!isAlive(find)) return;
    this.mutate(
      (draft) => {
        const stamp = this.stamp();
        draft.finds[id]._x = stamp;
        draft.finds[id]._m = {};
        for (const other of Object.values(draft.finds)) {
          if (other.id === id || !isAlive(other)) continue;
          if ((other.related || []).includes(id)) {
            setFields(other, { related: other.related.filter((r) => r !== id) }, stamp);
          }
        }
      },
      { toast: 'Находка удалена из архива', tone: 'info' },
    );
  }

  // --------------------------------------------------------------------- plan

  savePlanItem(input: { title: string; pomodoros: number; linkId?: string | null }, id?: string): string | null {
    if (!this.editable()) return null;
    const title = input.title.trim();
    if (!title) {
      this.toast('Назовите задачу', 'warn');
      return null;
    }
    const now = Date.now();
    const itemId = id || uid('pln');
    const pomodoros = Math.min(12, Math.max(1, Math.round(input.pomodoros || 1)));
    const linkId = input.linkId && isAlive(this.snapshot.doc.links[input.linkId]) ? input.linkId : undefined;
    let firstCreated = false;
    this.mutate((draft) => {
      const stamp = this.stamp();
      if (id && isAlive(draft.plan[id])) {
        const item = draft.plan[id];
        const donePomodoros = Math.min(item.donePomodoros || 0, pomodoros);
        const changed = changedFields(item, {
          title,
          pomodoros,
          linkId: linkId ?? undefined,
          donePomodoros,
          done: item.done || donePomodoros >= pomodoros,
        });
        if (Object.keys(changed).length === 0) return false;
        changed.updatedAt = now;
        setFields(item, changed, stamp);
        return true;
      }
      const item: PlanItem = {
        id: itemId,
        title,
        done: false,
        pomodoros,
        donePomodoros: 0,
        ...(linkId ? { linkId } : {}),
        createdAt: now,
        updatedAt: now,
        _m: {},
      };
      setFields(item, { title, pomodoros, done: false, donePomodoros: 0, ...(linkId ? { linkId } : {}), createdAt: now, updatedAt: now }, stamp);
      draft.plan[itemId] = item;
      firstCreated = true;
      return true;
    });
    let nextActive = this.snapshot.activePlanId;
    if (firstCreated && !nextActive) nextActive = itemId;
    if (id && this.snapshot.activePlanId === id && isAlive(this.snapshot.doc.plan[id]) && this.snapshot.doc.plan[id].done) {
      nextActive = nextUndonePlan(this.snapshot.doc, id);
    }
    if (nextActive !== this.snapshot.activePlanId) {
      this.snapshot = { ...this.snapshot, activePlanId: nextActive };
      this.emit();
      this.scheduleRuntimePersist();
    }
    return itemId;
  }

  togglePlanDone(id: string): void {
    if (!this.editable()) return;
    let markedDone = false;
    let nextActive = this.snapshot.activePlanId;
    this.mutate((draft) => {
      const item = draft.plan[id];
      if (!isAlive(item)) return;
      const done = !item.done;
      markedDone = done;
      setFields(item, { done, updatedAt: Date.now() }, this.stamp());
      if (done && nextActive === id) nextActive = nextUndonePlan(draft, id);
    });
    if (nextActive !== this.snapshot.activePlanId) {
      this.snapshot = { ...this.snapshot, activePlanId: nextActive };
      this.emit();
      this.scheduleRuntimePersist();
    }
    if (markedDone) this.toast('Задача отмечена выполненной', 'success');
  }

  deletePlanItem(id: string): void {
    if (!this.editable()) return;
    let nextActive = this.snapshot.activePlanId;
    this.mutate((draft) => {
      const item = draft.plan[id];
      if (!isAlive(item)) return;
      item._x = this.stamp();
      item._m = {};
      if (nextActive === id) nextActive = nextUndonePlan(draft, id);
    });
    if (nextActive !== this.snapshot.activePlanId) {
      this.snapshot = { ...this.snapshot, activePlanId: nextActive };
      this.emit();
      this.scheduleRuntimePersist();
    }
  }

  // -------------------------------------------------------------------- radar

  saveWatch(
    input: { url: string; title?: string; cadence: Cadence; status: WatchStatus; note: string },
    id?: string,
  ): string | null {
    if (!this.editable()) return null;
    const url = normalizeUrl(input.url);
    if (!isValidHttpUrl(url)) {
      this.toast('Нужна корректная ссылка: https://…', 'warn');
      return null;
    }
    const watchId = id || uid('wch');
    const now = Date.now();
    const cadence = input.cadence in CADENCE_META ? input.cadence : 'daily';
    this.mutate((draft) => {
      const stamp = this.stamp();
      if (id && isAlive(draft.watches[id])) {
        const w = draft.watches[id];
        const changed = changedFields(w, {
          url,
          title: (input.title || '').trim() || titleFromUrl(url),
          cadence,
          status: input.status,
          note: input.note.trim(),
        });
        if (Object.keys(changed).length === 0) return false;
        changed.updatedAt = now;
        setFields(w, changed, stamp);
        return true;
      } else {
        const w: RadarItem = {
          id: watchId,
          url,
          title: (input.title || '').trim() || titleFromUrl(url),
          cadence,
          status: input.status,
          note: input.note.trim(),
          checkCount: 0,
          changeCount: 0,
          createdAt: now,
          updatedAt: now,
          _m: {},
        };
        setFields(
          w,
          {
            url: w.url,
            title: w.title,
            cadence: w.cadence,
            status: w.status,
            note: w.note,
            checkCount: 0,
            changeCount: 0,
            createdAt: now,
            updatedAt: now,
          },
          stamp,
        );
        draft.watches[watchId] = w;
      }
    });
    this.toast(id ? 'Наблюдение обновлено' : 'Наблюдение добавлено в радар', 'success');
    return watchId;
  }

  setWatchStatus(id: string, status: WatchStatus): void {
    if (!this.editable()) return;
    this.mutate((draft) => {
      const w = draft.watches[id];
      if (!isAlive(w)) return;
      setFields(w, { status, updatedAt: Date.now() }, this.stamp());
    });
  }

  deleteWatch(id: string): void {
    if (!this.editable()) return;
    this.mutate(
      (draft) => {
        const w = draft.watches[id];
        if (!isAlive(w)) return;
        w._x = this.stamp();
        w._m = {};
      },
      { toast: 'Наблюдение удалено', tone: 'info' },
    );
  }

  async checkWatch(id: string, manual = false): Promise<void> {
    const watch = this.snapshot.doc.watches[id];
    if (!isAlive(watch) || this.snapshot.checkingWatchIds.includes(id)) return;
    this.patch({ checkingWatchIds: [...this.snapshot.checkingWatchIds, id] });
    try {
      const { html, finalUrl } = await fetchRadarHtml(watch.url);
      const snapshot = await buildSnapshot(html);
      const now = Date.now();
      const res: { outcome: 'baseline' | 'changed' | 'same' | 'gone' } = { outcome: 'same' };
      this.mutate((draft) => {
        const w = draft.watches[id];
        if (!isAlive(w)) {
          res.outcome = 'gone';
          return;
        }
        const stamp = this.stamp();
        const fields: Record<string, unknown> = {
          lastCheckedAt: now,
          checkCount: (w.checkCount || 0) + 1,
          lastError: '',
          lastExcerpt: snapshot.excerpt,
          lastTitle: snapshot.title || w.title,
          updatedAt: now,
        };
        if (!w.lastHash) {
          fields.lastHash = snapshot.hash;
          res.outcome = 'baseline';
        } else if (w.lastHash !== snapshot.hash) {
          fields.lastHash = snapshot.hash;
          fields.lastChangedAt = now;
          fields.changeCount = (w.changeCount || 0) + 1;
          res.outcome = 'changed';
        }
        setFields(w, fields, stamp);
        const outcome = res.outcome;
        if (outcome === 'baseline' || outcome === 'changed') {
          const eventId = uid('rad');
          const event: RadarEvent = {
            id: eventId,
            watchId: id,
            at: now,
            kind: outcome,
            summary:
              outcome === 'baseline'
                ? `Снимок зафиксирован · ${Math.max(1, Math.round(snapshot.length / 1000))} тыс. знаков`
                : `Содержимое изменилось · ${Math.max(1, Math.round(snapshot.length / 1000))} тыс. знаков`,
            url: finalUrl || w.url,
            title: w.title,
            _m: {},
          };
          setFields(event, { watchId: id, at: now, kind: outcome, summary: event.summary, url: event.url, title: event.title }, this.stamp());
          draft.radarEvents[eventId] = event;
        }
      });
      const outcome = res.outcome;
      if (manual) {
        if (outcome === 'changed') this.toast(`Радар: изменения на «${watch.title}»`, 'success');
        else if (outcome === 'baseline') this.toast('Радар: базовый снимок сохранён', 'success');
        else if (outcome === 'same') this.toast('Радар: страница без изменений', 'info');
      } else if (outcome === 'changed') {
        this.toast(`Радар: изменения на «${watch.title}»`, 'success');
      }
    } catch (err) {
      const now = Date.now();
      const message = err instanceof Error ? err.message : 'Не удалось проверить страницу';
      this.mutate((draft) => {
        const w = draft.watches[id];
        if (!isAlive(w)) return;
        setFields(
          w,
          { lastCheckedAt: now, lastError: message, checkCount: (w.checkCount || 0) + 1, updatedAt: now },
          this.stamp(),
        );
      });
      if (manual) this.toast(`Радар: ${message}`, 'warn');
    } finally {
      this.patch({ checkingWatchIds: this.snapshot.checkingWatchIds.filter((x) => x !== id) });
    }
  }

  async runDueRadarChecks(): Promise<void> {
    if (!this.snapshot.ready) return;
    const settings = { ...DEFAULT_SETTINGS, ...this.snapshot.doc.settings };
    if (!settings.radarAuto) return;
    const now = Date.now();
    const due = Object.values(this.snapshot.doc.watches)
      .filter(isAlive)
      .filter((w) => w.status === 'watching')
      .filter((w) => !this.snapshot.checkingWatchIds.includes(w.id))
      .filter((w) => !w.lastCheckedAt || now - w.lastCheckedAt >= (CADENCE_META[w.cadence]?.ms || CADENCE_META.daily.ms))
      .sort((a, b) => (a.lastCheckedAt || 0) - (b.lastCheckedAt || 0))
      .slice(0, 3);
    for (const w of due) {
      await this.checkWatch(w.id, false);
    }
  }

  // ---------------------------------------------------------------- import/export

  async exportBackup(): Promise<void> {
    const content = buildBackup(this.snapshot.doc, this.snapshot.workspaceCode);
    const date = new Date().toISOString().slice(0, 10);
    const saved = await saveTextFile(`focus-deck-${date}.json`, content, 'application/json');
    if (saved) this.toast('Резервная копия сохранена', 'success');
  }

  async exportCsv(): Promise<void> {
    const content = linksToCsv(this.snapshot.doc);
    const saved = await saveTextFile(`focus-deck-links-${new Date().toISOString().slice(0, 10)}.csv`, content, 'text/csv');
    if (saved) this.toast('Таблица ссылок сохранена', 'success');
  }

  importBackup(text: string): boolean {
    if (!this.editable()) return false;
    try {
      const parsed = parseBackup(text);
      this.hlc.observeDoc(parsed.doc);
      const result = mergeDocs(this.snapshot.doc, parsed.doc);
      this.applyDocFromMerge(result.doc);
      this.schedulePersist();
      this.scheduleRuntimePersist();
      this.sync.notifyLocalChange();
      this.toast('Резервная копия объединена с текущими данными', 'success');
      return true;
    } catch (err) {
      this.toast(err instanceof Error ? err.message : 'Не удалось импортировать файл', 'warn');
      return false;
    }
  }

  // ------------------------------------------------------------- workspace ops

  async joinWorkspace(input: string): Promise<boolean> {
    const code = formatCode(input);
    if (!isValidCode(code)) {
      this.toast('Код должен содержать минимум 16 символов', 'warn');
      return false;
    }
    this.sync.stop();
    const seeded = createSeedDoc(this.hlc, Date.now());
    const fresh = createBlankDoc();
    this.snapshot = {
      ...this.snapshot,
      workspaceCode: code,
      doc: fresh,
      awaitingSeed: true,
      pairSuggestion: null,
      activePlanId: null,
      embeddedAppId: null,
      timer: defaultTimer(seeded.settings.focusMin),
      sync: { ...this.snapshot.sync, status: 'connecting', error: null, workspaceCode: code },
      lastRemoteAt: null,
    };
    this.emit();
    await this.persistNow();
    await this.persistRuntimeNow();
    this.connectSync();
    this.toast('Подключаемся к пространству…', 'info');
    return true;
  }

  async createNewWorkspace(): Promise<void> {
    this.sync.stop();
    const code = generateWorkspaceCode();
    const doc = createSeedDoc(this.hlc, Date.now());
    this.hlc.observeDoc(doc);
    this.snapshot = {
      ...this.snapshot,
      workspaceCode: code,
      doc,
      awaitingSeed: false,
      pairSuggestion: null,
      activePlanId: nextUndonePlan(doc),
      embeddedAppId: null,
      timer: defaultTimer(doc.settings.focusMin),
      sync: { ...this.snapshot.sync, status: 'connecting', error: null, workspaceCode: code, lastSyncAt: null },
      lastRemoteAt: null,
    };
    this.emit();
    soundEngine.configure(doc.settings.sound, doc.settings.volume, doc.settings.quiet);
    await this.persistNow();
    await this.persistRuntimeNow();
    this.connectSync();
    this.toast('Создано новое пространство с чистым кодом', 'success');
  }

  /** Force an immediate sync round-trip (used by the sync panel button). */
  async syncNow(): Promise<void> {
    this.sync.notifyLocalChange();
    if (this.snapshot.sync.status === 'offline' || this.snapshot.sync.status === 'error') {
      this.connectSync();
    } else {
      await this.sync.publishNow();
    }
  }

  /** Used by the brand mark / reset demo only through explicit workspace creation. */
  dispose(): void {
    this.disposed = true;
    if (this.tickTimer) clearInterval(this.tickTimer);
    if (this.radarTimer) clearInterval(this.radarTimer);
    if (this.radarWarmup) clearTimeout(this.radarWarmup);
    this.sync.stop();
    for (const timer of this.toastTimers.values()) clearTimeout(timer);
  }
}

export const deckStore = new DeckStore();

export function useDeck(): DeckSnapshot {
  return useSyncExternalStore(deckStore.subscribe, deckStore.getSnapshot, deckStore.getSnapshot);
}

export { LINK_STATUS_META, dayKey, pluralRu, startOfDay };
