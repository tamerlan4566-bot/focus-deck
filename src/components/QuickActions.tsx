import { useState } from 'react';
import { Coffee, GraduationCap, Laptop, PictureInPicture2, Play, Pause, Sparkles } from 'lucide-react';
import { deckStore, useDeck } from '../state/store';
import { useLanguage } from '../state/language';
import { updateAppearance, useAppearance } from '../state/appearance';

const SCENARIOS = [
  { name: 'Учёба', icon: GraduationCap, focusMin: 45, breakMin: 10, longBreakMin: 20, sound: 'rain' as const },
  { name: 'Работа', icon: Laptop, focusMin: 25, breakMin: 5, longBreakMin: 15, sound: 'pink' as const },
  { name: 'Отдых', icon: Coffee, focusMin: 15, breakMin: 5, longBreakMin: 20, sound: 'ocean' as const },
];
export function QuickActions({ onMini }: { onMini: () => void }) {
  const { t } = useLanguage();
  const { timer, doc } = useDeck();
  const appearance = useAppearance();
  const [selected, setSelected] = useState('');
  return <section className="quick-actions" aria-label={t('Быстрые действия')}>
    <div className="quick-actions-group">
      <button type="button" className="btn btn-primary" onClick={() => deckStore.toggleTimer()}>
        {timer.running ? <Pause size={16} /> : <Play size={16} />} {t(timer.running ? 'Пауза' : 'Запустить таймер')}
      </button>
      <button type="button" className="btn btn-ghost" onClick={onMini}><PictureInPicture2 size={16} /> {t('Мини-таймер')}</button>
      <button type="button" className="btn btn-ghost" aria-pressed={appearance.smartFocus}
        onClick={() => updateAppearance({ smartFocus: !appearance.smartFocus })}>
        <Sparkles size={16} /> {t('Умный фокус')} · {appearance.smartFocus ? 'ON' : 'OFF'}
      </button>
    </div>
    <div className="quick-actions-group">
      <span className="quick-label">{t('Сценарий')}</span>
      {SCENARIOS.map(({ name, icon: Icon, ...preset }) => <button key={name} type="button"
        className={'btn btn-ghost preset-btn' + (selected === name ? ' is-selected' : '')}
        aria-pressed={selected === name} onClick={() => {
          deckStore.updateSettings({ focusMin: preset.focusMin, breakMin: preset.breakMin, longBreakMin: preset.longBreakMin });
          deckStore.setSound(preset.sound);
          setSelected(name);
        }}><Icon size={15} /> {t(name)}</button>)}
    </div>
    {timer.running && doc.settings.quiet && <small>{t('Тихий режим включён')}</small>}
  </section>;
}
