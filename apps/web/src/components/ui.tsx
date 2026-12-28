'use client';

import { useEffect, type ReactNode } from 'react';

const STATUS_STYLES: Record<string, string> = {
  approved: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  active: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  released: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  passed: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  completed: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  delivered: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  received: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  processed: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  preferred: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  healthy: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  shipped: 'bg-blue-50 text-blue-700 ring-blue-200',
  reserved: 'bg-blue-50 text-blue-700 ring-blue-200',
  acknowledged: 'bg-blue-50 text-blue-700 ring-blue-200',
  ready: 'bg-blue-50 text-blue-700 ring-blue-200',
  planned: 'bg-indigo-50 text-indigo-700 ring-indigo-200',
  partially_received: 'bg-sky-50 text-sky-700 ring-sky-200',
  pending: 'bg-amber-50 text-amber-800 ring-amber-200',
  pending_approval: 'bg-amber-50 text-amber-800 ring-amber-200',
  warning: 'bg-amber-50 text-amber-800 ring-amber-200',
  near_capacity: 'bg-amber-50 text-amber-800 ring-amber-200',
  draft: 'bg-slate-100 text-slate-700 ring-slate-200',
  superseded: 'bg-slate-100 text-slate-600 ring-slate-200',
  duplicate: 'bg-slate-100 text-slate-600 ring-slate-200',
  hold: 'bg-orange-50 text-orange-800 ring-orange-200',
  quarantine: 'bg-orange-50 text-orange-800 ring-orange-200',
  on_hold: 'bg-orange-50 text-orange-800 ring-orange-200',
  rejected: 'bg-red-50 text-red-700 ring-red-200',
  cancelled: 'bg-red-50 text-red-700 ring-red-200',
  critical: 'bg-red-50 text-red-700 ring-red-200',
  shortage: 'bg-red-50 text-red-700 ring-red-200',
  overloaded: 'bg-red-50 text-red-700 ring-red-200',
  dead_letter: 'bg-red-50 text-red-700 ring-red-200',
  at_risk: 'bg-red-50 text-red-700 ring-red-200',
};

export function StatusBadge({ status }: { status: string }) {
  const cls = STATUS_STYLES[status] || 'bg-slate-100 text-slate-700 ring-slate-200';
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${cls}`}>
      {status.replace(/_/g, ' ')}
    </span>
  );
}

export function KpiCard({
  label,
  value,
  hint,
  tone = 'default',
}: {
  label: string;
  value: string | number;
  hint?: string;
  tone?: 'default' | 'good' | 'warn' | 'danger';
}) {
  const accent =
    tone === 'good'
      ? 'border-l-4 border-l-emerald-500'
      : tone === 'warn'
        ? 'border-l-4 border-l-amber-500'
        : tone === 'danger'
          ? 'border-l-4 border-l-red-500'
          : 'border-l-4 border-l-brand-600';
  return (
    <div className={`rounded-xl border border-slate-200 bg-white p-4 shadow-sm ${accent}`}>
      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-1.5 text-2xl font-bold text-slate-900 tabular-nums">{value}</p>
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

export function EmptyState({ title, description, action }: { title: string; description: string; action?: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center">
      <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
      <p className="mt-1 text-sm text-slate-500">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorBanner({ message }: { message: string }) {
  return (
    <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
      <strong className="font-semibold">Error: </strong>
      {message}
    </div>
  );
}

export function SkeletonTable({ rows = 4, cols = 5 }: { rows?: number; cols?: number }) {
  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white p-4">
      <div className="animate-pulse space-y-3">
        {Array.from({ length: rows }).map((_, r) => (
          <div key={r} className="grid gap-3" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
            {Array.from({ length: cols }).map((_, c) => (
              <div key={c} className="h-4 rounded bg-slate-200" />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export interface ToastMessage {
  id: number;
  kind: 'success' | 'error' | 'info';
  text: string;
}

export function ToastContainer({ toasts, onDismiss }: { toasts: ToastMessage[]; onDismiss: (id: number) => void }) {
  if (toasts.length === 0) return null;
  return (
    <div aria-live="polite" className="fixed bottom-4 right-4 z-50 flex w-full max-w-sm flex-col gap-2 px-4 sm:px-0">
      {toasts.map((t) => {
        const cls =
          t.kind === 'success'
            ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
            : t.kind === 'error'
              ? 'border-red-300 bg-red-50 text-red-900'
              : 'border-slate-300 bg-white text-slate-900';
        return (
          <div key={t.id} className={`flex items-start justify-between gap-3 rounded-lg border px-4 py-3 text-sm shadow-lg ${cls}`}>
            <span>{t.text}</span>
            <button type="button" onClick={() => onDismiss(t.id)} aria-label="Dismiss notification" className="text-xs font-semibold opacity-70 hover:opacity-100">
              ✕
            </button>
          </div>
        );
      })}
    </div>
  );
}

export function Modal({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl">
        <div className="mb-4 flex items-center justify-between border-b border-slate-200 pb-3">
          <h3 className="text-base font-semibold text-slate-900">{title}</h3>
          <button type="button" onClick={onClose} aria-label="Close modal" className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900">
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  destructive = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal open={open} title={title} onClose={onCancel}>
      <p className="text-sm text-slate-600">{description}</p>
      <div className="mt-6 flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50">
          Cancel
        </button>
        <button
          type="button"
          onClick={onConfirm}
          className={`rounded-lg px-3.5 py-2 text-xs font-semibold text-white ${
            destructive ? 'bg-red-600 hover:bg-red-700' : 'bg-brand-600 hover:bg-brand-700'
          }`}
        >
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

export function HorizontalBarChart({
  title,
  items,
  unit = '',
}: {
  title: string;
  items: { label: string; value: number; color?: string }[];
  unit?: string;
}) {
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
      <div className="mt-4 space-y-3">
        {items.length === 0 ? (
          <p className="text-xs text-slate-500">No data yet.</p>
        ) : (
          items.map((item) => (
            <div key={item.label}>
              <div className="flex justify-between text-xs text-slate-700">
                <span className="truncate font-medium">{item.label}</span>
                <span className="tabular-nums font-semibold">{item.value.toLocaleString()}{unit}</span>
              </div>
              <div className="mt-1 h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className={`h-full rounded-full ${item.color || 'bg-brand-600'}`}
                  style={{ width: `${Math.min(100, Math.max(2, (item.value / max) * 100))}%` }}
                />
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
