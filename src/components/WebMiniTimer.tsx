import { useLanguage } from '../state/language';
import { useDeck, deckStore } from '../state/store';
import { formatCountdown } from '../lib/time';
import { X, Pause, Play } from 'lucide-react';

export function WebMiniTimer({ onClose }: { onClose: () => void }) {
  const { t } = useLanguage();
  const { timer } = useDeck();
  return <aside className="web-mini-timer" aria-label={t('Мини-таймер')}>
    <button type="button" className="icon-btn" aria-label={t('Закрыть')} onClick={onClose}><X size={16} /></button>
    <small>{t(timer.mode === 'focus' ? 'Фокус' : 'Перерыв')}</small>
    <strong>{formatCountdown(timer.remainingSec)}</strong>
    <button type="button" className="btn btn-ghost" onClick={() => deckStore.toggleTimer()}>
      {timer.running ? <Pause size={15} /> : <Play size={15} />} {t(timer.running ? 'Пауза' : 'Запустить таймер')}
    </button>
  </aside>;
}
