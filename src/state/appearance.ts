import { useSyncExternalStore } from 'react';

export type Appearance = { theme: 'forest' | 'ocean' | 'amber'; scale: 'normal' | 'large'; motion: boolean; smartFocus: boolean };
const defaults: Appearance = { theme: 'forest', scale: 'normal', motion: true, smartFocus: false };
let value = { ...defaults };
try {
  const saved = JSON.parse(localStorage.getItem('focus-deck-appearance') || '{}');
  if (['forest', 'ocean', 'amber'].includes(saved.theme)) value.theme = saved.theme;
  if (['normal', 'large'].includes(saved.scale)) value.scale = saved.scale;
  if (typeof saved.motion === 'boolean') value.motion = saved.motion;
  if (typeof saved.smartFocus === 'boolean') value.smartFocus = saved.smartFocus;
} catch { /* local preferences unavailable */ }
const listeners = new Set<() => void>();
function apply() {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = value.theme;
  document.documentElement.dataset.scale = value.scale;
  document.documentElement.dataset.motion = value.motion ? 'on' : 'off';
}
apply();
export function getAppearance() { return value; }
export function updateAppearance(patch: Partial<Appearance>) {
  value = { ...value, ...patch };
  try { localStorage.setItem('focus-deck-appearance', JSON.stringify(value)); } catch { /* local preferences unavailable */ }
  apply();
  listeners.forEach(fn => fn());
}
export function useAppearance() {
  return useSyncExternalStore(fn => { listeners.add(fn); return () => listeners.delete(fn); }, getAppearance, getAppearance);
}
