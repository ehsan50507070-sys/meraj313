import {
  AlertTriangle,
  CheckCircle2,
  Info,
  X,
  XCircle,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  subscribeApiToasts,
  type ApiToastPayload,
  type ApiToastVariant,
} from '../../infrastructure/api/toastBus';

const MAX_VISIBLE_TOASTS = 4;

function getVariantClasses(variant: ApiToastVariant): string {
  switch (variant) {
    case 'error':
      return 'bg-[var(--color-error-bg)] text-[var(--color-error-text)] border-[var(--color-error-text)]/30';
    case 'success':
      return 'bg-[var(--color-success-bg)] text-[var(--color-success-text)] border-[var(--color-success-text)]/30';
    case 'warning':
      return 'bg-[var(--color-warning-bg)] text-[var(--color-warning-text)] border-[var(--color-warning-text)]/30';
    case 'info':
    default:
      return 'bg-[var(--color-info-bg)] text-[var(--color-info-text)] border-[var(--color-info-text)]/30';
  }
}

function renderVariantIcon(variant: ApiToastVariant) {
  switch (variant) {
    case 'error':
      return <XCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />;
    case 'success':
      return <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />;
    case 'warning':
      return <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />;
    case 'info':
    default:
      return <Info className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />;
  }
}

export function ApiToastViewport() {
  const [toasts, setToasts] = useState<ApiToastPayload[]>([]);

  useEffect(() => {
    const timers = new Map<string, number>();

    const unsubscribe = subscribeApiToasts((incoming) => {
      setToasts((prev) => {
        const next = [...prev, incoming];
        return next.length > MAX_VISIBLE_TOASTS
          ? next.slice(next.length - MAX_VISIBLE_TOASTS)
          : next;
      });

      if (typeof window !== 'undefined') {
        const timerId = window.setTimeout(() => {
          setToasts((prev) => prev.filter((item) => item.id !== incoming.id));
          timers.delete(incoming.id);
        }, incoming.durationMs);
        timers.set(incoming.id, timerId);
      }
    });

    return () => {
      unsubscribe();
      for (const timerId of timers.values()) {
        window.clearTimeout(timerId);
      }
      timers.clear();
    };
  }, []);

  if (toasts.length === 0) {
    return null;
  }

  return (
    <div
      dir="rtl"
      aria-live="polite"
      aria-atomic="false"
      className="fixed bottom-4 left-4 z-[9999] flex flex-col gap-2.5 w-[min(24rem,calc(100vw-2rem))] pointer-events-none"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role={toast.variant === 'error' ? 'alert' : 'status'}
          className={`pointer-events-auto rounded-[var(--radius-control)] border shadow-lg px-3.5 py-3 flex items-start gap-2.5 text-xs sm:text-sm leading-relaxed transition-all ${getVariantClasses(toast.variant)}`}
        >
          {renderVariantIcon(toast.variant)}
          <div className="flex-1 min-w-0 space-y-0.5">
            {toast.title ? (
              <p className="font-bold text-xs sm:text-sm">{toast.title}</p>
            ) : null}
            <p className="break-words">{toast.message}</p>
          </div>
          <button
            type="button"
            onClick={() =>
              setToasts((prev) => prev.filter((item) => item.id !== toast.id))
            }
            aria-label="بستن اعلان"
            className="p-0.5 rounded opacity-75 hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-current shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  );
}
