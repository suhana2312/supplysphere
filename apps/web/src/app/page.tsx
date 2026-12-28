'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { apiFetch, planningFetch, analyticsFetch } from '@/lib/api-client';
import { barcodeSchema, loginSchema } from '@/lib/schemas';
import { EmptyState, ErrorBanner, KpiCard, StatusBadge } from '@/components/ui';

type Tab =
  | 'executive'
  | 'procurement'
  | 'supplier'
  | 'warehouse'
  | 'planning'
  | 'production'
  | 'quality'
  | 'dispatch';

const TABS: { id: Tab; label: string }[] = [
  { id: 'executive', label: 'Executive & Analytics' },
  { id: 'procurement', label: 'Procurement & POs' },
  { id: 'supplier', label: 'Supplier Portal' },
  { id: 'warehouse', label: 'Warehouse & Ledger' },
  { id: 'planning', label: 'MRP & Planning' },
  { id: 'production', label: 'Work Orders & BOM' },
  { id: 'quality', label: 'Quality & Holds' },
  { id: 'dispatch', label: 'Dispatch' },
];

interface DashboardSummary {
  openPurchaseOrders: number;
  openPoValueUsd: number;
  activeWorkOrders: number;
  batchesPendingOrHold: number;
  inventoryValueUsd: number;
  shippedDispatches: number;
  deadLetterJobs: number;
}

interface PurchaseOrder {
  id: string;
  po_number: string;
  supplier_name: string;
  status: string;
  total_amount: number;
  expected_date: string;
}

interface StockBalance {
  id: string;
  sku: string;
  item_name: string;
  warehouse_code: string;
  bin_code: string;
  batch_code: string;
  quality_status: string;
  on_hand_qty: number;
  reserved_qty: number;
  available_qty: number;
  base_uom: string;
}

interface WorkOrder {
  id: string;
  wo_number: string;
  finished_sku: string;
  bom_code: string;
  planned_qty: number;
  produced_qty: number;
  status: string;
  work_center_code: string;
}

interface Inspection {
  id: string;
  inspection_number: string;
  batch_code: string;
  sku: string;
  inspection_type: string;
  sample_size: number;
  defect_count: number;
  disposition: string;
  inspector_name: string;
}

interface DispatchRow {
  id: string;
  dispatch_number: string;
  customer_name: string;
  destination: string;
  status: string;
  tracking_number: string | null;
}

const DEMO_ACCOUNTS = [
  { label: 'Finance Officer', email: 'finance@supplysphere.local', hint: 'Full access & approvals' },
  { label: 'Procurement Officer', email: 'procurement@supplysphere.local', hint: 'Suppliers & POs' },
  { label: 'Production Planner', email: 'planner@supplysphere.local', hint: 'BOMs, WOs & MRP' },
  { label: 'Warehouse Operator', email: 'warehouse@supplysphere.local', hint: 'Stock, GRN & dispatch' },
  { label: 'Quality Inspector', email: 'quality@supplysphere.local', hint: 'Inspections & holds' },
  { label: 'Supplier (Apex)', email: 'supplier.apex@supplysphere.local', hint: 'Scoped supplier portal' },
];

const DEMO_PASSWORD = process.env.NEXT_PUBLIC_DEMO_PASSWORD || 'Supply@2026!';

export default function SupplySphereDashboard() {
  const [activeTab, setActiveTab] = useState<Tab>('executive');
  const [user, setUser] = useState<{ fullName: string; role: string; email: string } | null>(null);
  const [email, setEmail] = useState('finance@supplysphere.local');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);

  const [barcodeInput, setBarcodeInput] = useState('SS|SKU:RM-STL-001|LOT:LOT-STL-2026-001|QTY:10|UOM:kg');
  const [barcodeError, setBarcodeError] = useState<string | null>(null);
  const [barcodeResult, setBarcodeResult] = useState<Record<string, unknown> | null>(null);

  const [mrpResult, setMrpResult] = useState<Record<string, unknown> | null>(null);
  const [analyticsResult, setAnalyticsResult] = useState<Record<string, unknown> | null>(null);

  const summaryQuery = useQuery({
    queryKey: ['summary'],
    queryFn: () => apiFetch<DashboardSummary>('/dashboard/summary'),
    enabled: Boolean(user),
  });

  const posQuery = useQuery({
    queryKey: ['purchase-orders'],
    queryFn: () => apiFetch<{ items: PurchaseOrder[] }>('/purchase-orders'),
    enabled: Boolean(user) && (activeTab === 'procurement' || activeTab === 'supplier'),
  });

  const stockQuery = useQuery({
    queryKey: ['stock-balances'],
    queryFn: () => apiFetch<StockBalance[]>('/inventory/balances'),
    enabled: Boolean(user) && activeTab === 'warehouse',
  });

  const woQuery = useQuery({
    queryKey: ['work-orders'],
    queryFn: () => apiFetch<{ items: WorkOrder[] }>('/work-orders'),
    enabled: Boolean(user) && activeTab === 'production',
  });

  const qcQuery = useQuery({
    queryKey: ['inspections'],
    queryFn: () => apiFetch<{ items: Inspection[] }>('/quality/inspections'),
    enabled: Boolean(user) && activeTab === 'quality',
  });

  const dispatchQuery = useQuery({
    queryKey: ['dispatches'],
    queryFn: () => apiFetch<{ items: DispatchRow[] }>('/dispatches'),
    enabled: Boolean(user) && activeTab === 'dispatch',
  });

  const loginMutation = useMutation({
    mutationFn: (creds: { email: string; password: string }) =>
      apiFetch<{ accessToken: string; user: { fullName: string; role: string; email: string } }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify(creds),
      }),
    onSuccess: (data) => {
      window.sessionStorage.setItem('ss_access_token', data.accessToken);
      setUser(data.user);
      setAuthError(null);
    },
    onError: (err: Error) => setAuthError(err.message),
  });

  const runMrpMutation = useMutation({
    mutationFn: () =>
      planningFetch<Record<string, unknown>>('/mrp/run', {
        horizon_days: 30,
        demand_orders: [{ order_id: 'SO-DEMO-1', finished_sku: 'FG-GBX-100', quantity: 15, due_in_days: 10 }],
        bom_map: {
          'FG-GBX-100': [
            { sku: 'RM-STL-001', qty_per_parent: 10, uom: 'kg', base_uom: 'kg', scrap_factor_pct: 5 },
            { sku: 'RM-BRG-002', qty_per_parent: 4, uom: 'ea', base_uom: 'ea', scrap_factor_pct: 0 },
            { sku: 'RM-LUB-003', qty_per_parent: 500, uom: 'mL', base_uom: 'L', scrap_factor_pct: 0 },
          ],
        },
        inventory: [
          { sku: 'RM-STL-001', on_hand_qty: 100, reserved_qty: 0, on_order_qty: 0, lead_time_days: 12, safety_stock: 80, unit_cost: 4.5 },
          { sku: 'RM-BRG-002', on_hand_qty: 80, reserved_qty: 0, on_order_qty: 0, lead_time_days: 10, safety_stock: 40, unit_cost: 8.2 },
          { sku: 'RM-LUB-003', on_hand_qty: 40, reserved_qty: 0, on_order_qty: 0, lead_time_days: 4, safety_stock: 20, unit_cost: 12.0 },
        ],
      }),
    onSuccess: (data) => setMrpResult(data),
  });

  const runAnalyticsMutation = useMutation({
    mutationFn: () =>
      analyticsFetch<Record<string, unknown>>('/analytics/supplier-performance', [
        { supplier_code: 'SUP-APEX', supplier_name: 'Apex Precision Metals Ltd', promised_date: '2026-04-10', delivered_date: '2026-04-09', ordered_qty: 200, received_qty: 200, defective_qty: 1 },
        { supplier_code: 'SUP-NOVA', supplier_name: 'Nova Industrial Bearings Co', promised_date: '2026-04-10', delivered_date: '2026-04-15', ordered_qty: 150, received_qty: 140, defective_qty: 4 },
      ]),
    onSuccess: (data) => setAnalyticsResult(data),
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

  async function handleBarcodeScan(e: FormEvent) {
    e.preventDefault();
    setBarcodeError(null);
    const parsed = barcodeSchema.safeParse({ code: barcodeInput });
    if (!parsed.success) {
      setBarcodeError(parsed.error.issues[0]?.message || 'Invalid barcode');
      return;
    }
    try {
      const res = await apiFetch<Record<string, unknown>>('/integrations/barcode/scan', {
        method: 'POST',
        body: JSON.stringify(parsed.data),
      });
      setBarcodeResult(res);
    } catch (err) {
      setBarcodeError(err instanceof Error ? err.message : 'Barcode lookup failed');
    }
  }

  if (!user) {
    return (
      <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-4 py-12">
        <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
          <div className="mb-6">
            <span className="inline-block rounded bg-brand-50 px-2 py-0.5 text-xs font-semibold text-brand-700">PROJECT 15</span>
            <h1 className="mt-2 text-2xl font-bold text-slate-900">SupplySphere</h1>
            <p className="mt-1 text-sm text-slate-500">Procurement, Warehouse, Production Planning & Quality Platform</p>
          </div>
          {authError && <div className="mb-4"><ErrorBanner message={authError} /></div>}
          <form onSubmit={handleLogin} className="space-y-4" noValidate>
            <div>
              <label htmlFor="email" className="block text-sm font-medium text-slate-700">Work Email</label>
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
              <label htmlFor="password" className="block text-sm font-medium text-slate-700">Password</label>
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
      </main>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6 py-4">
          <div>
            <h1 className="text-xl font-bold text-slate-900">SupplySphere</h1>
            <p className="text-xs text-slate-500">Apex Midwest Plant · Connected to Core API, MRP & Analytics</p>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-sm text-slate-700">
              {user.fullName} <span className="ml-1 rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">{user.role}</span>
            </span>
            <button
              type="button"
              onClick={() => {
                window.sessionStorage.removeItem('ss_access_token');
                setUser(null);
              }}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              Sign out
            </button>
          </div>
        </div>
        <nav aria-label="Operations modules" className="mx-auto flex max-w-7xl gap-1 overflow-x-auto px-6">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              aria-current={activeTab === t.id ? 'page' : undefined}
              className={`whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium transition ${
                activeTab === t.id
                  ? 'border-brand-600 text-brand-700'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </nav>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-6 py-6">
        {activeTab === 'executive' && (
          <section aria-labelledby="exec-heading" className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 id="exec-heading" className="text-lg font-semibold text-slate-900">Executive Operations Overview</h2>
              <button
                type="button"
                onClick={() => runAnalyticsMutation.mutate()}
                className="rounded-lg bg-brand-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-700"
              >
                {runAnalyticsMutation.isPending ? 'Calculating…' : 'Run Supplier Scorecard (FastAPI)'}
              </button>
            </div>
            {summaryQuery.isError && <ErrorBanner message={(summaryQuery.error as Error).message} />}
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <KpiCard label="Inventory Value" value={`$${(summaryQuery.data?.inventoryValueUsd ?? 0).toLocaleString()}`} hint="Released + pending lots" />
              <KpiCard label="Open POs" value={summaryQuery.data?.openPurchaseOrders ?? 0} hint={`$${(summaryQuery.data?.openPoValueUsd ?? 0).toLocaleString()} committed`} />
              <KpiCard label="Active Work Orders" value={summaryQuery.data?.activeWorkOrders ?? 0} hint="Planned, reserved & released" />
              <KpiCard label="Batches Hold / Pending QC" value={summaryQuery.data?.batchesPendingOrHold ?? 0} hint={`DLQ jobs: ${summaryQuery.data?.deadLetterJobs ?? 0}`} />
            </div>
            {analyticsResult && (
              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <h3 className="text-sm font-semibold text-slate-900">Live Supplier Scorecard Output</h3>
                <pre className="mt-3 overflow-x-auto rounded-lg bg-slate-900 p-4 text-xs text-slate-100">{JSON.stringify(analyticsResult, null, 2)}</pre>
              </div>
            )}
          </section>
        )}

        {(activeTab === 'procurement' || activeTab === 'supplier') && (
          <section className="space-y-4">
            <h2 className="text-lg font-semibold text-slate-900">
              {activeTab === 'supplier' ? 'Supplier Portal (Scoped Purchase Orders)' : 'Procurement & Purchase Orders'}
            </h2>
            {posQuery.isError && <ErrorBanner message={(posQuery.error as Error).message} />}
            {posQuery.isLoading && <p className="text-sm text-slate-500">Loading purchase orders…</p>}
            {posQuery.data && posQuery.data.items.length === 0 && (
              <EmptyState title="No purchase orders" description="No POs match your current role scope." />
            )}
            {posQuery.data && posQuery.data.items.length > 0 && (
              <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                <table className="min-w-full divide-y divide-slate-200 text-sm">
                  <thead className="bg-slate-50 text-left text-xs font-semibold uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-3">PO Number</th>
                      <th className="px-4 py-3">Supplier</th>
                      <th className="px-4 py-3">Expected</th>
                      <th className="px-4 py-3">Amount</th>
                      <th className="px-4 py-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {posQuery.data.items.map((po) => (
                      <tr key={po.id}>
                        <td className="px-4 py-3 font-mono font-medium text-slate-900">{po.po_number}</td>
                        <td className="px-4 py-3">{po.supplier_name}</td>
                        <td className="px-4 py-3">{po.expected_date}</td>
                        <td className="px-4 py-3 tabular-nums">${Number(po.total_amount).toLocaleString()}</td>
                        <td className="px-4 py-3"><StatusBadge status={po.status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {activeTab === 'warehouse' && (
          <section className="space-y-6">
            <h2 className="text-lg font-semibold text-slate-900">Warehouse Stock Balances & Barcode Scanner</h2>
            <form onSubmit={handleBarcodeScan} className="flex flex-wrap gap-3 rounded-xl border border-slate-200 bg-white p-4">
              <label htmlFor="barcode" className="sr-only">Barcode or QR Payload</label>
              <input
                id="barcode"
                value={barcodeInput}
                onChange={(e) => setBarcodeInput(e.target.value)}
                className="min-w-[280px] flex-1 rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs"
              />
              <button type="submit" className="rounded-lg bg-brand-600 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-700">
                Scan & Validate
              </button>
            </form>
            {barcodeError && <ErrorBanner message={barcodeError} />}
            {barcodeResult && (
              <pre className="overflow-x-auto rounded-xl bg-slate-900 p-4 text-xs text-slate-100">{JSON.stringify(barcodeResult, null, 2)}</pre>
            )}
            {stockQuery.isError && <ErrorBanner message={(stockQuery.error as Error).message} />}
            {stockQuery.data && (
              <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                <table className="min-w-full divide-y divide-slate-200 text-sm">
                  <thead className="bg-slate-50 text-left text-xs font-semibold uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-3">SKU</th>
                      <th className="px-4 py-3">Batch</th>
                      <th className="px-4 py-3">Warehouse / Bin</th>
                      <th className="px-4 py-3">On Hand</th>
                      <th className="px-4 py-3">Reserved</th>
                      <th className="px-4 py-3">Available</th>
                      <th className="px-4 py-3">QC Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {stockQuery.data.map((sb) => (
                      <tr key={sb.id}>
                        <td className="px-4 py-3 font-medium">{sb.sku}</td>
                        <td className="px-4 py-3 font-mono text-xs">{sb.batch_code}</td>
                        <td className="px-4 py-3">{sb.warehouse_code} / {sb.bin_code}</td>
                        <td className="px-4 py-3 tabular-nums">{sb.on_hand_qty} {sb.base_uom}</td>
                        <td className="px-4 py-3 tabular-nums">{sb.reserved_qty}</td>
                        <td className="px-4 py-3 font-semibold tabular-nums">{sb.available_qty}</td>
                        <td className="px-4 py-3"><StatusBadge status={sb.quality_status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {activeTab === 'planning' && (
          <section className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-slate-900">MRP Explosion & Shortage Planning</h2>
              <button
                type="button"
                onClick={() => runMrpMutation.mutate()}
                className="rounded-lg bg-brand-600 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-700"
              >
                {runMrpMutation.isPending ? 'Running MRP…' : 'Run MRP for 15× FG-GBX-100'}
              </button>
            </div>
            {runMrpMutation.isError && <ErrorBanner message={(runMrpMutation.error as Error).message} />}
            {mrpResult ? (
              <pre className="overflow-x-auto rounded-xl bg-slate-900 p-4 text-xs text-slate-100">{JSON.stringify(mrpResult, null, 2)}</pre>
            ) : (
              <EmptyState title="No MRP run executed" description="Click 'Run MRP' to invoke the Python FastAPI planning service and inspect explainable shortages." />
            )}
          </section>
        )}

        {activeTab === 'production' && (
          <section className="space-y-4">
            <h2 className="text-lg font-semibold text-slate-900">Work Orders & BOMs</h2>
            {woQuery.isError && <ErrorBanner message={(woQuery.error as Error).message} />}
            {woQuery.data && woQuery.data.items.length === 0 ? (
              <EmptyState title="No work orders yet" description="Create a work order via POST /api/v1/work-orders to reserve materials and track production." />
            ) : (
              woQuery.data && (
                <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                  <table className="min-w-full divide-y divide-slate-200 text-sm">
                    <thead className="bg-slate-50 text-left text-xs font-semibold uppercase text-slate-500">
                      <tr>
                        <th className="px-4 py-3">WO #</th>
                        <th className="px-4 py-3">Finished SKU</th>
                        <th className="px-4 py-3">BOM</th>
                        <th className="px-4 py-3">Work Center</th>
                        <th className="px-4 py-3">Planned / Produced</th>
                        <th className="px-4 py-3">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {woQuery.data.items.map((wo) => (
                        <tr key={wo.id}>
                          <td className="px-4 py-3 font-mono font-medium">{wo.wo_number}</td>
                          <td className="px-4 py-3">{wo.finished_sku}</td>
                          <td className="px-4 py-3">{wo.bom_code}</td>
                          <td className="px-4 py-3">{wo.work_center_code}</td>
                          <td className="px-4 py-3 tabular-nums">{wo.planned_qty} / {wo.produced_qty}</td>
                          <td className="px-4 py-3"><StatusBadge status={wo.status} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            )}
          </section>
        )}

        {activeTab === 'quality' && (
          <section className="space-y-4">
            <h2 className="text-lg font-semibold text-slate-900">Quality Inspections & Hold / Release</h2>
            {qcQuery.isError && <ErrorBanner message={(qcQuery.error as Error).message} />}
            {qcQuery.data && qcQuery.data.items.length === 0 ? (
              <EmptyState title="No inspections recorded" description="Record incoming, in-process, or final inspections via the quality API." />
            ) : (
              qcQuery.data && (
                <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                  <table className="min-w-full divide-y divide-slate-200 text-sm">
                    <thead className="bg-slate-50 text-left text-xs font-semibold uppercase text-slate-500">
                      <tr>
                        <th className="px-4 py-3">Inspection #</th>
                        <th className="px-4 py-3">Batch</th>
                        <th className="px-4 py-3">Type</th>
                        <th className="px-4 py-3">Defects / Sample</th>
                        <th className="px-4 py-3">Disposition</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {qcQuery.data.items.map((q) => (
                        <tr key={q.id}>
                          <td className="px-4 py-3 font-mono">{q.inspection_number}</td>
                          <td className="px-4 py-3 font-mono text-xs">{q.batch_code}</td>
                          <td className="px-4 py-3">{q.inspection_type}</td>
                          <td className="px-4 py-3 tabular-nums">{q.defect_count} / {q.sample_size}</td>
                          <td className="px-4 py-3"><StatusBadge status={q.disposition} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            )}
          </section>
        )}

        {activeTab === 'dispatch' && (
          <section className="space-y-4">
            <h2 className="text-lg font-semibold text-slate-900">Finished Goods Dispatch</h2>
            {dispatchQuery.isError && <ErrorBanner message={(dispatchQuery.error as Error).message} />}
            {dispatchQuery.data && dispatchQuery.data.items.length === 0 ? (
              <EmptyState title="No dispatches created" description="Only QC-released finished good batches can be dispatched." />
            ) : (
              dispatchQuery.data && (
                <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                  <table className="min-w-full divide-y divide-slate-200 text-sm">
                    <thead className="bg-slate-50 text-left text-xs font-semibold uppercase text-slate-500">
                      <tr>
                        <th className="px-4 py-3">Dispatch #</th>
                        <th className="px-4 py-3">Customer</th>
                        <th className="px-4 py-3">Destination</th>
                        <th className="px-4 py-3">Tracking</th>
                        <th className="px-4 py-3">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {dispatchQuery.data.items.map((d) => (
                        <tr key={d.id}>
                          <td className="px-4 py-3 font-mono">{d.dispatch_number}</td>
                          <td className="px-4 py-3">{d.customer_name}</td>
                          <td className="px-4 py-3">{d.destination}</td>
                          <td className="px-4 py-3 font-mono text-xs">{d.tracking_number || '—'}</td>
                          <td className="px-4 py-3"><StatusBadge status={d.status} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            )}
          </section>
        )}
      </main>
    </div>
  );
}
