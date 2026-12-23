import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  ArrowUpRight,
  Check,
  Copy,
  KeyRound,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { deckStore, useDeck } from '../state/store';
import { copyText, type Route } from '../state/ui';
import { formatCode as prettyCode, isValidCode } from '../lib/crypto';
import { openWebWithCode } from '../lib/storage';
import { Modal, cn } from './ui';

export function SyncModal({ open, onClose, onOpenSettings }: { open: boolean; onClose: () => void; onOpenSettings: () => void }) {
  const snap = useDeck();
  const { workspaceCode: code, sync, appInfo } = snap;
  const isDesktop = appInfo.platform === 'desktop';
  const pairLink = useMemo(() => `${appInfo.webUrl}#pair=${encodeURIComponent(code)}`, [appInfo.webUrl, code]);

  const [qr, setQr] = useState<string>('');
  const [copied, setCopied] = useState<'code' | 'link' | null>(null);
  const [joinValue, setJoinValue] = useState('');
  const [joinError, setJoinError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    QRCode.toDataURL(pairLink, { margin: 1, width: 420, errorCorrectionLevel: 'M', color: { dark: '#07130f', light: '#eafff5' } })
      .then((url) => {
        if (!cancelled) setQr(url);
      })
      .catch(() => {
        if (!cancelled) setQr('');
      });
    return () => {
      cancelled = true;
    };
  }, [open, pairLink]);

  useEffect(() => {
    if (!open) {
      setJoinValue('');
      setJoinError('');
      setCopied(null);
    }
  }, [open]);

  const copy = async (text: string, which: 'code' | 'link') => {
    const ok = await copyText(text);
    if (ok) {
      setCopied(which);
      setTimeout(() => setCopied((cur) => (cur === which ? null : cur)), 1800);
    }
    deckStore.toast(ok ? 'Скопировано в буфер обмена' : 'Не удалось скопировать', ok ? 'success' : 'warn');
  };

  const openWeb = async () => {
    await openWebWithCode(pairLink);
  };

  const join = async () => {
    const formatted = prettyCode(joinValue);
    if (!isValidCode(formatted)) {
      setJoinError('Введите код пространства: минимум 16 символов из букв и цифр.');
      return;
    }
    setBusy(true);
    setJoinError('');
    const ok = await deckStore.joinWorkspace(formatted);
    setBusy(false);
    if (ok) {
      setJoinValue('');
      onClose();
    }
  };

  const statusTone =
    sync.status === 'synced' ? 'ok' : sync.status === 'offline' || sync.status === 'error' ? 'warn' : 'wait';
  const statusLabel =
    sync.status === 'synced'
      ? 'Синхронизировано'
      : sync.status === 'syncing'
        ? 'Обмен изменениями…'
        : sync.status === 'connecting'
          ? 'Подключение к relay…'
          : sync.status === 'offline'
            ? 'Нет связи — работаем офлайн'
            : 'Ошибка синхронизации';

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Подключение устройств"
      eyebrow="Синхронизация"
      size="lg"
      className="sync-modal"
      footer={
        <>
          <span className="sync-foot-note">
            <ShieldCheck size={14} /> Данные зашифрованы на устройстве · ключ = код пространства
          </span>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Готово
          </button>
        </>
      }
    >
      <div className="sync-intro">
        <div className={cn('sync-state-banner', `tone-${statusTone}`)}>
          {statusTone === 'ok' ? <Wifi size={16} /> : statusTone === 'warn' ? <WifiOff size={16} /> : <RefreshCw size={16} className="spin" />}
          <div>
            <strong>{statusLabel}</strong>
            <span>
              {sync.error ? sync.error : 'Изменения с этого устройства уходят в зашифрованное пространство и приходят с других.'}
            </span>
          </div>
        </div>

        <div className="sync-pair-grid">
          <div className="sync-qr-col">
            <div className="sync-qr-frame">
              {qr ? <img src={qr} alt="QR-код для подключения веб-версии" width={190} height={190} /> : <QrCode size={40} />}
            </div>
            <p className="sync-qr-caption">
              Наведите камеру телефона — откроется веб-версия с доступом к этому пространству.
            </p>
          </div>

          <div className="sync-code-col">
            <div className="sync-code-label">
              <KeyRound size={14} /> Код пространства
            </div>
            <div className="sync-code-box">
              <code>{prettyCode(code)}</code>
              <button
                type="button"
                className="icon-btn icon-btn-sm"
                onClick={() => void copy(code, 'code')}
                title="Скопировать код"
                aria-label="Скопировать код пространства"
              >
                {copied === 'code' ? <Check size={15} /> : <Copy size={15} />}
              </button>
            </div>
            <p className="sync-code-hint">
              Это одновременно адрес и ключ шифрования. Введите его на другом устройстве в разделе «Подключиться к существующему».
            </p>

            <div className="sync-pair-actions">
              <button type="button" className="btn btn-primary" onClick={() => void openWeb()}>
                <ArrowUpRight size={16} /> {isDesktop ? 'Открыть веб-версию с доступом' : 'Открыть это пространство в новой вкладке'}
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => void copy(pairLink, 'link')}>
                {copied === 'link' ? <Check size={15} /> : <Copy size={15} />} Копировать ссылку-приглашение
              </button>
            </div>

            <ol className="sync-steps">
              <li><span>1</span> Нажмите «Открыть веб-версию» — ссылка уже содержит код пространства.</li>
              <li><span>2</span> Или отсканируйте QR камерой телефона и добавьте страницу на главный экран.</li>
              <li><span>3</span> Изменения на любом устройстве появятся на остальных автоматически.</li>
            </ol>
          </div>
        </div>
      </div>

      <div className="sync-join">
        <div className="sync-join-head">
          <Smartphone size={15} />
          <div>
            <strong>Подключиться к существующему пространству</strong>
            <span>Введите код с другого устройства. Текущие данные этого устройства останутся под его старым кодом.</span>
          </div>
        </div>
        <div className="sync-join-row">
          <input
            value={joinValue}
            onChange={(e) => {
              setJoinValue(e.target.value.toUpperCase());
              setJoinError('');
            }}
            placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
            className={cn('mono-input', joinError && 'has-error')}
            aria-label="Код существующего пространства"
            onKeyDown={(e) => {
              if (e.key === 'Enter') void join();
            }}
          />
          <button type="button" className="btn btn-amber" onClick={() => void join()} disabled={busy || !joinValue.trim()}>
            {busy ? 'Подключаемся…' : 'Подключиться'}
          </button>
        </div>
        {joinError && <div className="sync-join-error">{joinError}</div>}
      </div>

      <div className="sync-modal-links">
        <button
          type="button"
          className="link-btn"
          onClick={() => {
            onClose();
            onOpenSettings();
          }}
        >
          Настройки синхронизации, импорт и экспорт →
        </button>
        <span className="sync-broker">relay: {sync.broker}</span>
      </div>
    </Modal>
  );
}

export type { Route };
