import type { ExternalAppItem, Settings, Stamp, Stamped, WorkspaceDoc } from '../types';

/**
 * Hybrid Logical Clock.
 * Stamp format: <unix-ms>:<logical-counter-base36>:<device-id>
 * Ordering: wall time, then logical counter, then device id (deterministic tie-break).
 */
export class HLC {
  lastMs = 0;
  counter = 0;

  constructor(public deviceId: string) {}

  observe(stamp?: string | null): void {
    if (!stamp) return;
    const parts = stamp.split(':');
    const ms = Number(parts[0]);
    if (Number.isFinite(ms) && ms > this.lastMs) {
      this.lastMs = ms;
      this.counter = 0;
    }
  }

  observeDoc(doc: unknown): void {
    const visit = (value: unknown): void => {
      if (!value || typeof value !== 'object') return;
      if (Array.isArray(value)) {
        for (const item of value) visit(item);
        return;
      }
      const obj = value as Record<string, unknown>;
      if (obj._m && typeof obj._m === 'object') {
        for (const stamp of Object.values(obj._m as Record<string, unknown>)) {
          if (typeof stamp === 'string') this.observe(stamp);
        }
      }
      if (typeof obj._x === 'string') this.observe(obj._x);
      for (const key of Object.keys(obj)) {
        if (key === '_m' || key === '_x') continue;
        visit(obj[key]);
      }
    };
    visit(doc);
  }

  next(): Stamp {
    const wall = Date.now();
    if (wall > this.lastMs) {
      this.lastMs = wall;
      this.counter = 0;
    } else {
      this.counter += 1;
    }
    return `${this.lastMs}:${this.counter.toString(36)}:${this.deviceId}`;
  }

  static parse(stamp: string): { ms: number; counter: number; device: string } | null {
    const parts = stamp.split(':');
    if (parts.length < 3) return null;
    const ms = Number(parts[0]);
    const counter = parseInt(parts[1], 36);
    if (!Number.isFinite(ms) || !Number.isFinite(counter)) return null;
    return { ms, counter, device: parts.slice(2).join(':') };
  }
}

export function compareStamp(a?: string | null, b?: string | null): number {
  if (a === b) return 0;
  if (!a) return -1;
  if (!b) return 1;
  const pa = HLC.parse(a);
  const pb = HLC.parse(b);
  if (!pa || !pb) return a < b ? -1 : 1;
  if (pa.ms !== pb.ms) return pa.ms < pb.ms ? -1 : 1;
  if (pa.counter !== pb.counter) return pa.counter < pb.counter ? -1 : 1;
  if (pa.device === pb.device) return 0;
  return pa.device < pb.device ? -1 : 1;
}

export function maxStamp(a?: string | null, b?: string | null): string | undefined {
  if (!a) return b || undefined;
  if (!b) return a;
  return compareStamp(a, b) >= 0 ? a : b;
}

/**
 * Join two versions of one entity.
 * - Values are merged per field using LWW (HLC + device id tie-break).
 * - Deletion is a tombstone and wins over concurrent field edits (remove-wins).
 */
export function mergeEntity<T extends Stamped & { id: string }>(
  local: T | undefined | null,
  remote: T | undefined | null,
): T | undefined {
  if (!local && !remote) return undefined;
  if ((local && local._x) || (remote && remote._x)) {
    const x = maxStamp(local?._x, remote?._x) || '';
    return { id: (local ?? remote)!.id, _m: {}, _x: x } as unknown as T;
  }
  const l = local as T | undefined;
  const r = remote as T | undefined;
  const fieldKeys = new Set<string>();
  for (const source of [l, r]) {
    if (!source) continue;
    for (const key of Object.keys(source)) {
      if (key === 'id' || key === '_m' || key === '_x') continue;
      fieldKeys.add(key);
    }
    for (const key of Object.keys(source._m || {})) fieldKeys.add(key);
  }
  const out: Record<string, unknown> = { id: (l ?? r)!.id };
  const meta: Record<string, Stamp> = {};
  for (const key of Array.from(fieldKeys).sort()) {
    const ls = l?._m?.[key];
    const rs = r?._m?.[key];
    const cmp = compareStamp(ls, rs);
    const source = cmp >= 0 ? l : r;
    const stamp = cmp >= 0 ? ls : rs;
    if (!stamp) continue;
    const value = (source as Record<string, unknown> | undefined)?.[key];
    // If the winning side is missing the value, fall back to the other side.
    const fallbackValue = source === l ? (r as Record<string, unknown> | undefined)?.[key] : (l as Record<string, unknown> | undefined)?.[key];
    const finalValue = value !== undefined ? value : fallbackValue;
    if (finalValue === undefined) continue;
    out[key] = finalValue;
    meta[key] = stamp;
  }
  out._m = meta;
  return out as unknown as T;
}

function mergeCollection<T extends Stamped & { id: string }>(
  local: Record<string, T>,
  remote: Record<string, T>,
): Record<string, T> {
  const ids = new Set<string>([...Object.keys(local), ...Object.keys(remote)]);
  const out: Record<string, T> = {};
  for (const id of Array.from(ids).sort()) {
    const merged = mergeEntity<T>(local[id], remote[id]);
    if (merged) out[id] = merged;
  }
  return out;
}

function mergeSettings(local: Settings, remote: Settings): Settings {
  const keys = new Set<string>([...Object.keys(local), ...Object.keys(remote)]);
  keys.delete('_m');
  const out: Record<string, unknown> = {};
  const meta: Record<string, Stamp> = {};
  for (const key of Array.from(keys).sort()) {
    const ls = local._m?.[key];
    const rs = remote._m?.[key];
    const cmp = compareStamp(ls, rs);
    const source = cmp >= 0 ? local : remote;
    const stamp = cmp >= 0 ? ls : rs;
    let value = (source as unknown as Record<string, unknown>)[key];
    if (value === undefined && !stamp) {
      value = (local as unknown as Record<string, unknown>)[key] ?? (remote as unknown as Record<string, unknown>)[key];
    }
    if (value === undefined) continue;
    out[key] = value;
    if (stamp) meta[key] = stamp;
  }
  out._m = meta;
  return out as unknown as Settings;
}

export interface MergeResult {
  doc: WorkspaceDoc;
  localChanged: boolean;
  remoteChanged: boolean;
}

/** Key-order-insensitive serialization, so logically equal docs compare equal. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, val) => {
    if (!val || typeof val !== 'object' || Array.isArray(val)) return val;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(val as Record<string, unknown>).sort()) {
      sorted[key] = (val as Record<string, unknown>)[key];
    }
    return sorted;
  });
}

function same(a: unknown, b: unknown): boolean {
  return canonical(a) === canonical(b);
}

export function mergeDocs(local: WorkspaceDoc, remote: WorkspaceDoc): MergeResult {
  const doc: WorkspaceDoc = {
    schema: 2,
    links: mergeCollection(local.links, remote.links),
    finds: mergeCollection(local.finds, remote.finds),
    plan: mergeCollection(local.plan, remote.plan),
    sessions: mergeCollection(local.sessions, remote.sessions),
    watches: mergeCollection(local.watches, remote.watches),
    radarEvents: mergeCollection(local.radarEvents, remote.radarEvents),
    // `apps` appeared in 1.1.0: older documents (or older peers) may not have it yet.
    apps: mergeCollection<ExternalAppItem>(
      (local.apps as Record<string, ExternalAppItem> | undefined) ?? {},
      (remote.apps as Record<string, ExternalAppItem> | undefined) ?? {},
    ),
    settings: mergeSettings(local.settings, remote.settings),
  };
  return {
    doc,
    localChanged: !same(doc, local),
    remoteChanged: !same(doc, remote),
  };
}

/** Quick, non-cryptographic similarity id used only to show whether two docs differ. */
export function docDigest(doc: WorkspaceDoc): string {
  const json = JSON.stringify(doc);
  let h = 2166136261;
  for (let i = 0; i < json.length; i++) {
    h ^= json.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}
