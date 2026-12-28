import { useEffect, useState } from 'react';
import { AudioLines, SlidersHorizontal } from 'lucide-react';
import { useLanguage } from '../state/language';
import { useDeck, deckStore } from '../state/store';
import { SOUND_META } from '../lib/meta';
import { soundEngine } from '../lib/audio';
import { getSoundMix, MIX_SOUNDS, singleSoundMix, type SoundMix } from '../lib/soundMix';

export function SoundMixerPanel() {
  const { t } = useLanguage();
  const { doc } = useDeck();
  const [mix, setMix] = useState(getSoundMix);
  useEffect(() => {
    const refresh = () => setMix(getSoundMix());
    window.addEventListener('focus-deck-mix-change', refresh);
    return () => window.removeEventListener('focus-deck-mix-change', refresh);
  }, []);
  const change = (next: SoundMix) => {
    soundEngine.setMix(next);
    setMix(getSoundMix());
    window.dispatchEvent(new Event('focus-deck-mix-change'));
  };
  return <div className="mix-panel">
    <button type="button" className="btn btn-ghost mix-toggle" aria-pressed={mix.enabled}
      onClick={() => change(mix.enabled ? { ...mix, enabled: false } : { ...singleSoundMix(doc.settings.sound === 'silence' ? 'rain' : doc.settings.sound), enabled: true })}>
      <SlidersHorizontal size={16} /> {t('Микшер звуков')} <span>{mix.enabled ? 'ON' : 'OFF'}</span>
    </button>
    {mix.enabled && <div className="mix-levels">
      {MIX_SOUNDS.map(id => <label key={id} className="mix-level">
        <AudioLines size={14} /><span>{t(SOUND_META[id].label)}</span>
        <input type="range" min={0} max={100} value={Math.round(mix.levels[id] * 100)}
          disabled={doc.settings.quiet} onChange={e => change({ ...mix, levels: { ...mix.levels, [id]: Number(e.target.value) / 100 } })} />
        <small>{Math.round(mix.levels[id] * 100)}%</small>
      </label>)}
    </div>}
    {mix.enabled && <button type="button" className="text-link" onClick={() => { change({ ...mix, enabled: false }); deckStore.setSound('silence'); }}>{t('Выключить звуки')}</button>}
  </div>;
}
