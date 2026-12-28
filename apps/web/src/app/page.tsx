'use client';

import { useCallback, useState, type FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api-client';
import { loginSchema } from '@/lib/schemas';
import { ErrorBanner, ToastContainer, type ToastMessage } from '@/components/ui';
import { ProcurementModule } from '@/components/modules/procurement';
import { InventoryModule } from '@/components/modules/inventory';
import { ProductionModule } from '@/components/modules/production';
import { DispatchModule, QualityModule } from '@/components/modules/quality-dispatch';
import { ExecutiveModule, PlanningModule } from '@/components/modules/planning-analytics';
import { AuditModule, IntegrationsModule } from '@/components/modules/integrations-audit';

type Tab =
  | 'executive'
  | 'procurement'
  | 'supplier'
  | 'inventory'
  | 'planning'
  | 'production'
  | 'quality'
  | 'dispatch'
  | 'integrations'
  | 'audit';

const NAV_ITEMS: { id: Tab; label: string; group: string; roles: string[] }[] = [
  { id: 'executive', label: 'Executive & Analytics', group: 'Overview', roles: ['finance_officer', 'procurement_officer', 'production_planner', 'warehouse_operator', 'quality_inspector'] },
  { id: 'procurement', label: 'Procurement & POs', group: 'Supply Chain', roles: ['finance_officer', 'procurement_officer', 'production_planner'] },
  { id: 'supplier', label: 'Supplier Portal', group: 'Supply Chain', roles: ['supplier', 'procurement_officer', 'finance_officer'] },
  { id: 'inventory', label: 'Warehouse & Ledger', group: 'Supply Chain', roles: ['finance_officer', 'warehouse_operator', 'production_planner', 'procurement_officer', 'quality_inspector'] },
  { id: 'planning', label: 'MRP & Planning', group: 'Manufacturing', roles: ['finance_officer', 'production_planner', 'procurement_officer'] },
  { id: 'production', label: 'Work Orders & BOM', group: 'Manufacturing', roles: ['finance_officer', 'production_planner', 'warehouse_operator', 'quality_inspector'] },
  { id: 'quality', label: 'Quality & Holds', group: 'Quality & Logistics', roles: ['finance_officer', 'quality_inspector', 'production_planner', 'warehouse_operator'] },
  { id: 'dispatch', label: 'Dispatch & Shipping', group: 'Quality & Logistics', roles: ['finance_officer', 'warehouse_operator', 'production_planner'] },
  { id: 'integrations', label: 'Integrations & Jobs', group: 'Platform', roles: ['finance_officer', 'procurement_officer', 'production_planner', 'warehouse_operator'] },
  { id: 'audit', label: 'Audit Trail', group: 'Platform', roles: ['finance_officer', 'quality_inspector'] },
];

const DEMO_ACCOUNTS = [
  { label: 'Finance Officer', email: 'finance@supplysphere.local', hint: 'Full access & approvals' },
  { label: 'Procurement Officer', email: 'procurement@supplysphere.local', hint: 'Suppliers & POs' },
  { label: 'Production Planner', email: 'planner@supplysphere.local', hint: 'BOMs, WOs & MRP' },
  { label: 'Warehouse Operator', email: 'warehouse@supplysphere.local', hint: 'Stock, GRN & dispatch' },
  { label: 'Quality Inspector', email: 'quality@supplysphere.local', hint: 'Inspections & holds' },
  { label: 'Supplier (Apex)', email: 'supplier.apex@supplysphere.local', hint: 'Scoped supplier portal' },
];

const DEFAULT_TAB_BY_ROLE: Record<string, Tab> = {
  finance_officer: 'executive',
  procurement_officer: 'procurement',
  production_planner: 'production',
  warehouse_operator: 'inventory',
  quality_inspector: 'quality',
  supplier: 'supplier',
};

const DEMO_PASSWORD = process.env.NEXT_PUBLIC_DEMO_PASSWORD || 'Supply@2026!';

export default function SupplySphereDashboard() {
  const [user, setUser] = useState<{ fullName: string; role: string; email: string } | null>(null);
  const [activeTab, setActiveTab] = useState<Tab>('executive');
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const [email, setEmail] = useState('finance@supplysphere.local');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const toast = useCallback((kind: 'success' | 'error' | 'info', text: string) => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, kind, text }]);
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 4500);
  }, []);

  const loginMutation = useMutation({
    mutationFn: (creds: { email: string; password: string }) =>
      apiFetch<{ accessToken: string; refreshToken: string; user: { fullName: string; role: string; email: string } }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify(creds),
      }),
    onSuccess: (data) => {
      window.sessionStorage.setItem('ss_access_token', data.accessToken);
      window.sessionStorage.setItem('ss_refresh_token', data.refreshToken);
      setUser(data.user);
      setActiveTab(DEFAULT_TAB_BY_ROLE[data.user.role] || 'executive');
      setAuthError(null);
      toast('success', `Welcome back, ${data.user.fullName}.`);
    },
    onError: (err: Error) => setAuthError(err.message),
  });

  function handleLogin(e: FormEvent) {
    e.preventDefault();
    const parsed = loginSchema.safeParse({ email, password });
    if (!parsed.success) {
      setAuthError(parsed.error.issues[0]?.message || 'Invalid credentials format');
      return;
    }
    loginMutation.mutate(parsed.data);
  }

  function handleLogout() {
    window.sessionStorage.removeItem('ss_access_token');
    window.sessionStorage.removeItem('ss_refresh_token');
    setUser(null);
    setSidebarOpen(false);
  }

  if (!user) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-900 via-brand-900 to-slate-800 px-4 py-12">
        <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-8 shadow-2xl">
          <div className="mb-6">
            <span className="inline-block rounded bg-brand-50 px-2.5 py-0.5 text-xs font-semibold text-brand-700">PROJECT 15 · ENTERPRISE ERP</span>
            <h1 className="mt-2 text-2xl font-bold text-slate-900">SupplySphere</h1>
            <p className="mt-1 text-sm text-slate-500">Procurement, Warehouse, Production Planning & Quality Platform</p>
          </div>
          {authError && <div className="mb-4"><ErrorBanner message={authError} /></div>}
          <form onSubmit={handleLogin} className="space-y-4" noValidate>
            <div>
              <label htmlFor="email" className="block text-xs font-semibold uppercase tracking-wide text-slate-600">Work Email</label>
              <input
                id="email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-100"
              />
            </div>
            <div>
              <label htmlFor="password" className="block text-xs font-semibold uppercase tracking-wide text-slate-600">Password</label>
              <input
                id="password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-100"
              />
            </div>
            <button
              type="submit"
              disabled={loginMutation.isPending}
              className="w-full rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 disabled:opacity-60"
            >
              {loginMutation.isPending ? 'Signing in…' : 'Sign in to Operations Console'}
            </button>
          </form>

          <div className="mt-6 border-t border-slate-200 pt-5">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Quick Demo Sign-In (Synthetic Accounts)</p>
            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {DEMO_ACCOUNTS.map((acct) => (
                <button
                  key={acct.email}
                  type="button"
                  disabled={loginMutation.isPending}
                  onClick={() => {
                    setEmail(acct.email);
                    setPassword(DEMO_PASSWORD);
                    setAuthError(null);
                    loginMutation.mutate({ email: acct.email, password: DEMO_PASSWORD });
                  }}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-left transition hover:border-brand-600 hover:bg-brand-50 disabled:opacity-60"
                >
                  <div className="text-xs font-semibold text-slate-900">{acct.label}</div>
                  <div className="text-[11px] text-slate-500">{acct.hint}</div>
                </button>
              ))}
            </div>
          </div>
        </div>
        <ToastContainer toasts={toasts} onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))} />
      </main>
    );
  }

  const allowedNav = NAV_ITEMS.filter((n) => n.roles.includes(user.role));
  const groups = Array.from(new Set(allowedNav.map((n) => n.group)));

  return (
    <div className="flex min-h-screen bg-slate-50">
      {/* Sidebar */}
      <aside className={`fixed inset-y-0 left-0 z-30 flex w-64 flex-col bg-slate-900 text-slate-100 transition-transform lg:static lg:translate-x-0 ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'}`}>
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div>
            <div className="text-base font-bold tracking-tight text-white">SupplySphere</div>
            <div className="text-[11px] text-slate-400">Manufacturing ERP v1.0</div>
          </div>
          <button type="button" onClick={() => setSidebarOpen(false)} aria-label="Close sidebar" className="text-slate-400 lg:hidden">✕</button>
        </div>

        <nav aria-label="Primary navigation" className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
          {groups.map((grp) => (
            <div key={grp}>
              <div className="px-2 text-[10px] font-semibold uppercase tracking-wider text-slate-500">{grp}</div>
              <div className="mt-1.5 space-y-1">
                {allowedNav.filter((n) => n.group === grp).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => { setActiveTab(item.id); setSidebarOpen(false); }}
                    aria-current={activeTab === item.id ? 'page' : undefined}
                    className={`flex w-full items-center rounded-lg px-3 py-2 text-left text-xs font-medium transition ${
                      activeTab === item.id ? 'bg-brand-600 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </nav>

        <div className="border-t border-slate-800 p-4 text-xs">
          <div className="font-semibold text-white">{user.fullName}</div>
          <div className="mt-0.5 text-[11px] text-slate-400">{user.role.replace(/_/g, ' ')}</div>
          <button type="button" onClick={handleLogout} className="mt-3 w-full rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800">
            Sign out
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3 lg:px-6">
          <div className="flex items-center gap-3">
            <button type="button" onClick={() => setSidebarOpen(true)} aria-label="Open menu" className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-700 lg:hidden">
              Menu
            </button>
            <div>
              <div className="text-sm font-semibold text-slate-900">Apex Midwest Plant</div>
              <div className="text-[11px] text-slate-500">Live API · FastAPI MRP · FastAPI Analytics</div>
            </div>
          </div>
          <span className="hidden rounded-full bg-emerald-50 px-3 py-1 text-[11px] font-medium text-emerald-700 ring-1 ring-emerald-200 sm:inline-flex">
            System Operational
          </span>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 lg:px-6">
          {activeTab === 'executive' && <ExecutiveModule toast={toast} />}
          {activeTab === 'procurement' && <ProcurementModule role={user.role} toast={toast} />}
          {activeTab === 'supplier' && <ProcurementModule role={user.role} supplierOnly toast={toast} />}
          {activeTab === 'inventory' && <InventoryModule role={user.role} toast={toast} />}
          {activeTab === 'planning' && <PlanningModule toast={toast} />}
          {activeTab === 'production' && <ProductionModule role={user.role} toast={toast} />}
          {activeTab === 'quality' && <QualityModule role={user.role} toast={toast} />}
          {activeTab === 'dispatch' && <DispatchModule role={user.role} toast={toast} />}
          {activeTab === 'integrations' && <IntegrationsModule role={user.role} toast={toast} />}
          {activeTab === 'audit' && <AuditModule />}
        </main>
      </div>

      <ToastContainer toasts={toasts} onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))} />
    </div>
  );
}
