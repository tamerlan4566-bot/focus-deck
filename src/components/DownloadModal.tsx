import { useLanguage } from '../state/language';
import { useMemo } from 'react';
import { ArrowUpRight, Download, Github, ShieldCheck } from 'lucide-react';
import { Modal, cn } from './ui';
import {
  APP_VERSION,
  LICENSE_NAME,
  OS_LABELS,
  RELEASES_URL,
  SOURCE_URL,
  detectOsKind,
  downloadAssets,
  recommendedDownloadId,
} from '../lib/downloads';

/**
 * One-click downloads from GitHub Releases for Windows and Linux.
 * Detects the visitor's OS and marks the recommended file (Windows → installer, Debian/Ubuntu → .deb, other Linux → AppImage).
 */
export function DownloadModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, language } = useLanguage();
  const osKind = useMemo(() => detectOsKind(), []);
  const recommended = recommendedDownloadId(osKind);
  const assets = useMemo(() => downloadAssets(), []);
  let lastGroup = '';

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t("Скачать Focus Deck")}
      eyebrow={`${t("Загрузка")} · ${APP_VERSION}`}
      size="lg"
      className="download-modal"
    >
      <p className="download-lead">
        {recommended ? (
          <>
            {t("Похоже, у вас")} <strong>{OS_LABELS[osKind]}</strong>. {osKind === 'linux' ? t('Для Ubuntu и Debian доступен .deb, для остальных дистрибутивов — AppImage.') : t('Рекомендуем отмеченный файл.')}{' '}
          </>
        ) : (
          <>{t("Автоматически определить систему не удалось — выберите подходящий файл ниже.")} </>
        )}
        {t("Один клик открывает прямую загрузку с GitHub Releases.")}
      </p>

      <div className="download-list">
        {assets.map((asset) => {
          const showGroup = asset.group !== lastGroup;
          lastGroup = asset.group;
          const isRecommended = asset.id === recommended;
          return (
            <div key={asset.id} className="download-row-wrap">
              {showGroup && <div className="download-group-label">{asset.group}</div>}
              <a
                className={cn('download-option', isRecommended && 'is-recommended')}
                href={asset.url}
                target="_blank"
                rel="noopener noreferrer"
                data-asset={asset.id}
                data-recommended={isRecommended ? 'true' : 'false'}
                data-file={asset.file}
              >
                <span className="download-option-icon"><Download size={18} /></span>
                <span className="download-option-text">
                  <strong>{t(asset.title)}</strong>
                  <small>{t(asset.note)}</small>
                  <code>{asset.file}</code>
                </span>
                {isRecommended && <span className="download-option-badge">{t("рекомендуем")}</span>}
              </a>
            </div>
          );
        })}
      </div>

      <div className="download-hint">
        <strong>Linux:</strong> AppImage — <code>chmod +x FocusDeck-{APP_VERSION}-Linux-x64.AppImage</code> и запустить;
        .deb — двойной клик или <code>sudo apt install ./файл.deb</code>. Сборки не подписаны сертификатом кода, поэтому
        Windows SmartScreen может попросить подтверждение при первом запуске.
      </div>

      <div className="download-links">
        <a href={SOURCE_URL} target="_blank" rel="noopener noreferrer" data-link="source">
          <Github size={15} /> {t("Исходный код")} · {LICENSE_NAME}
        </a>
        <a href={RELEASES_URL} target="_blank" rel="noopener noreferrer" data-link="releases">
          <ArrowUpRight size={15} /> Все релизы на GitHub
        </a>
        <span className="download-open-badge"><ShieldCheck size={14} /> {t("Открытый код")}</span>
      </div>
    </Modal>
  );
}
