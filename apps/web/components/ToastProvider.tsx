'use client';

import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

export type ToastKind = 'success' | 'error' | 'info';
type Toast = { id: number; message: string; kind: ToastKind };
type Notify = (message: string, kind?: ToastKind) => void;

const ToastContext = createContext<Notify>(() => undefined);

export function useToast(): Notify {
  return useContext(ToastContext);
}

/** Global, auto-dismissing notifications for every user action. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const notify = useCallback<Notify>((message, kind = 'success') => {
    if (!message) return;
    const id = Date.now() + Math.random();
    setToasts((previous) => [...previous, { id, message, kind }]);
    window.setTimeout(() => setToasts((previous) => previous.filter((toast) => toast.id !== id)), 5000);
  }, []);

  return (
    <ToastContext.Provider value={notify}>
      {children}
      <div className="pointer-events-none fixed bottom-5 start-5 z-[100] flex w-[min(380px,calc(100vw-2.5rem))] flex-col gap-2" aria-live="polite" aria-atomic="false">
        {toasts.map((toast) => {
          const Icon = toast.kind === 'success' ? CheckCircle2 : toast.kind === 'error' ? AlertCircle : Info;
          const tone = toast.kind === 'success'
            ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
            : toast.kind === 'error'
              ? 'border-red-200 bg-red-50 text-red-900'
              : 'border-sky-200 bg-sky-50 text-sky-900';
          return (
            <div key={toast.id} role="status" className={`pointer-events-auto flex items-start gap-2 rounded-xl border px-4 py-3 text-sm shadow-lg ${tone}`}>
              <Icon size={18} className="mt-0.5 shrink-0" />
              <span className="flex-1 break-words leading-6">{toast.message}</span>
              <button
                type="button"
                aria-label="Close notification"
                className="shrink-0 opacity-60 hover:opacity-100"
                onClick={() => setToasts((previous) => previous.filter((item) => item.id !== toast.id))}
              >
                <X size={16} />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}
