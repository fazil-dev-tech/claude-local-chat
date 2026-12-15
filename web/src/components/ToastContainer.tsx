import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { useChatStore } from '../store/chatStore';

export function ToastContainer() {
  const { toasts, dismissToast } = useChatStore();

  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed right-4 bottom-20 z-50 flex w-full max-w-sm flex-col gap-2"
    >
      {toasts.map((toast) => {
        const icon =
          toast.kind === 'error' ? (
            <AlertCircle className="h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
          ) : toast.kind === 'warning' ? (
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
          ) : toast.kind === 'success' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          ) : (
            <Info className="h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400" />
          );

        return (
          <div
            key={toast.id}
            role="status"
            className="pointer-events-auto flex items-start gap-2.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-3 text-xs shadow-lg"
          >
            {icon}
            <div className="min-w-0 flex-1 space-y-1">
              {toast.title && (
                <div className="font-semibold text-[var(--text-primary)]">{toast.title}</div>
              )}
              <div className="text-[var(--text-secondary)]">{toast.message}</div>
              {toast.actionLabel && toast.onAction && (
                <button
                  type="button"
                  onClick={toast.onAction}
                  className="mt-1 inline-block rounded-lg bg-[var(--accent)] px-2.5 py-1 font-medium text-white hover:bg-[var(--accent-hover)]"
                >
                  {toast.actionLabel}
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              aria-label="Dismiss notification"
              className="rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
