import type { ReactNode } from 'react';

const STATUS_STYLES: Record<string, string> = {
  approved: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  released: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  passed: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  completed: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  shipped: 'bg-blue-50 text-blue-700 ring-blue-200',
  reserved: 'bg-blue-50 text-blue-700 ring-blue-200',
  acknowledged: 'bg-blue-50 text-blue-700 ring-blue-200',
  pending: 'bg-amber-50 text-amber-800 ring-amber-200',
  pending_approval: 'bg-amber-50 text-amber-800 ring-amber-200',
  hold: 'bg-orange-50 text-orange-800 ring-orange-200',
  quarantine: 'bg-orange-50 text-orange-800 ring-orange-200',
  rejected: 'bg-red-50 text-red-700 ring-red-200',
  shortage: 'bg-red-50 text-red-700 ring-red-200',
  overloaded: 'bg-red-50 text-red-700 ring-red-200',
  dead_letter: 'bg-red-50 text-red-700 ring-red-200',
};

export function StatusBadge({ status }: { status: string }) {
  const cls = STATUS_STYLES[status] || 'bg-slate-100 text-slate-700 ring-slate-200';
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${cls}`}>
      {status.replace(/_/g, ' ')}
    </span>
  );
}

export function KpiCard({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-2 text-2xl font-semibold text-slate-900 tabular-nums">{value}</p>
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
