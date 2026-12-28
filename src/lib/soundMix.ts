import type { SoundId } from '../types';

export const MIX_SOUNDS = ['rain', 'pink', 'fire', 'wind', 'ocean'] as const;
export type MixSound = typeof MIX_SOUNDS[number];
export type SoundMix = { enabled: boolean; levels: Record<MixSound, number> };
const empty = (): SoundMix => ({ enabled: false, levels: { rain: 0.6, pink: 0, fire: 0, wind: 0, ocean: 0 } });
let mix: SoundMix = empty();
try {
  const saved = JSON.parse(localStorage.getItem('focus-deck-sound-mix') || 'null');
  if (saved && typeof saved.enabled === 'boolean') {
    mix = { enabled: saved.enabled, levels: { ...mix.levels } };
    for (const id of MIX_SOUNDS) {
      const n = saved.levels?.[id];
      if (typeof n === 'number' && Number.isFinite(n)) mix.levels[id] = Math.max(0, Math.min(1, n));
    }
  }
} catch { /* local preferences unavailable */ }
export function getSoundMix(): SoundMix { return mix; }
export function saveSoundMix(next: SoundMix): void {
  mix = { enabled: next.enabled, levels: { ...next.levels } };
  try { localStorage.setItem('focus-deck-sound-mix', JSON.stringify(mix)); } catch { /* local preferences unavailable */ }
}
export function singleSoundMix(sound: SoundId): SoundMix {
  const next = empty();
  for (const id of MIX_SOUNDS) next.levels[id] = id === sound ? 0.6 : 0;
  return next;
}
