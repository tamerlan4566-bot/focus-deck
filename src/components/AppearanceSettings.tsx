import { useLanguage } from '../state/language';
import { updateAppearance, useAppearance, type Appearance } from '../state/appearance';

export function AppearanceSettings() {
  const { t } = useLanguage();
  const a = useAppearance();
  return <section className="card settings-card appearance-settings">
    <div className="eyebrow">{t('Интерфейс')}</div>
    <h2 className="card-title">{t('Внешний вид')}</h2>
    <label>{t('Цветовая тема')}
      <select value={a.theme} onChange={e => updateAppearance({ theme: e.target.value as Appearance['theme'] })}>
        <option value="forest">{t('Лес')}</option><option value="ocean">{t('Океан')}</option><option value="amber">{t('Янтарь')}</option>
      </select>
    </label>
    <label>{t('Размер интерфейса')}
      <select value={a.scale} onChange={e => updateAppearance({ scale: e.target.value as Appearance['scale'] })}>
        <option value="normal">{t('Обычный')}</option><option value="large">{t('Крупный')}</option>
      </select>
    </label>
    <label className="inline-switch"><input type="checkbox" checked={a.motion} onChange={e => updateAppearance({ motion: e.target.checked })} /> {t('Плавные анимации')}</label>
  </section>;
}
