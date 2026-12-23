import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { domainColor } from '../lib/meta';
import { domainOf, monogramOf } from '../lib/domain';

export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

export function LogoMark({ size = 40 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 44 44" fill="none" aria-hidden="true" className="logo-mark">
      <defs>
        <linearGradient id="fd-logo-grad" x1="8" y1="10" x2="34" y2="32" gradientUnits="userSpaceOnUse">
          <stop stopColor="#49E3A4" />
          <stop offset="1" stopColor="#1EAE7A" />
        </linearGradient>
        <linearGradient id="fd-logo-amber" x1="16" y1="14" x2="36" y2="34" gradientUnits="userSpaceOnUse">
          <stop stopColor="#FFC46A" />
          <stop offset="1" stopColor="#F08B3C" />
        </linearGradient>
      </defs>
      <rect x="1" y="1" width="42" height="42" rx="13" fill="#0E1916" stroke="rgba(255,255,255,0.10)" />
      <rect x="8" y="10" width="20" height="15" rx="5" fill="url(#fd-logo-grad)" opacity="0.92" transform="rotate(-7 8 10)" />
      <rect x="17" y="18" width="20" height="16" rx="5.5" fill="#0D1715" stroke="url(#fd-logo-amber)" strokeWidth="1.8" />
      <circle cx="27" cy="26" r="3.4" fill="url(#fd-logo-amber)" />
      <circle cx="27" cy="26" r="6.2" stroke="#F7A34B" strokeOpacity="0.35" strokeWidth="1.2" />
    </svg>
  );
}

export function Monogram({ domain, label, size = 'md' }: { domain?: string; label?: string; size?: 'sm' | 'md' | 'lg' }) {
  const key = domain || label || 'focus';
  const color = domainColor(key);
  const style = { '--mono-from': color.from, '--mono-to': color.to } as CSSProperties;
  return (
    <span className={cn('monogram', `monogram-${size}`)} style={style} aria-hidden="true">
      {monogramOf(domain || label || '•')}
    </span>
  );
}

export function domainMonogram(url: string, size: 'sm' | 'md' | 'lg' = 'md') {
  return <Monogram domain={domainOf(url)} size={size} />;
}

export function Tags({ tags, onTagClick, limit }: { tags: string[]; onTagClick?: (tag: string) => void; limit?: number }) {
  const list = limit ? tags.slice(0, limit) : tags;
  const rest = limit && tags.length > limit ? tags.length - limit : 0;
  if (!tags.length) return null;
  return (
    <span className="tags">
      {list.map((tag) => (
        <button
          key={tag}
          type="button"
          className={cn('tag', onTagClick && 'tag-clickable')}
          onClick={onTagClick ? (e) => { e.stopPropagation(); onTagClick(tag); } : undefined}
          tabIndex={onTagClick ? 0 : -1}
        >
          #{tag}
        </button>
      ))}
      {rest > 0 && <span className="tag tag-more">+{rest}</span>}
    </span>
  );
}

export function ProgressBar({ value, tone = 'emerald', height = 6 }: { value: number; tone?: 'emerald' | 'amber' | 'coral'; height?: number }) {
  const width = Math.min(100, Math.max(0, value));
  return (
    <span className={cn('progress', `progress-${tone}`)} style={{ height }} role="progressbar" aria-valuenow={width} aria-valuemin={0} aria-valuemax={100}>
      <span className="progress-fill" style={{ width: `${width}%` }} />
    </span>
  );
}

export function Switch({ checked, onChange, label, tone = 'emerald' }: { checked: boolean; onChange: (next: boolean) => void; label: string; tone?: 'emerald' | 'amber' }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className={cn('switch', checked && 'is-on', `switch-${tone}`)}
      onClick={() => onChange(!checked)}
    >
      <span className="switch-thumb" />
    </button>
  );
}

export function Field({ label, hint, children, className }: { label: string; hint?: string; children: ReactNode; className?: string }) {
  return (
    <label className={cn('field', className)}>
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

export function EmptyState({ icon, title, text, action }: { icon: ReactNode; title: string; text: string; action?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-icon">{icon}</div>
      <h3>{title}</h3>
      <p>{text}</p>
      {action && <div className="empty-action">{action}</div>}
    </div>
  );
}

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  eyebrow?: string;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

export function Modal({ open, onClose, title, eyebrow, children, footer, size = 'md', className }: ModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const timer = setTimeout(() => {
      const root = dialogRef.current;
      if (!root) return;
      const target = root.querySelector<HTMLElement>('[data-autofocus], input:not([type="hidden"]), textarea, select, button.modal-autofocus');
      target?.focus({ preventScroll: true });
    }, 30);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
      clearTimeout(timer);
    };
  }, [open]);

  if (!open) return null;

  return createPortal(
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div ref={dialogRef} className={cn('modal', `modal-${size}`, className)} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <div>
            {eyebrow && <div className="eyebrow">{eyebrow}</div>}
            <h2>{title}</h2>
          </div>
          <button type="button" className="icon-btn modal-close" onClick={onClose} aria-label="Закрыть">
            <X size={18} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Подтвердить',
  cancelLabel = 'Отмена',
  danger = false,
  onConfirm,
  onClose,
}: ConfirmDialogProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={cn('btn', danger ? 'btn-danger' : 'btn-primary')}
            onClick={() => {
              onConfirm();
              onClose();
            }}
          >
            {confirmLabel}
          </button>
        </>
      }
    >
      <div className="confirm-text">{message}</div>
    </Modal>
  );
}
