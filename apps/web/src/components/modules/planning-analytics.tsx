'use client';

import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { analyticsFetch, apiFetch, planningFetch } from '@/lib/api-client';
import { HorizontalBarChart, KpiCard, StatusBadge } from '@/components/ui';

interface Summary {
  totalSuppliers: number;
  totalPurchaseOrders: number;
  pendingApprovals: number;
  openPurchaseOrders: number;
  openPoValueUsd: number;
  activeWorkOrders: number;
  completedWorkOrders: number;
  batchesPendingOrHold: number;
  inventoryValueUsd: number;
  lowStockItems: number;
  shippedDispatches: number;
  qualityRejectionRatePct: number;
  productionYieldPct: number;
  fulfillmentRatePct: number;
  downtimeMinutes: number;
  deadLetterJobs: number;
}

export function ExecutiveModule({ toast }: { toast: (kind: 'success' | 'error' | 'info', text: string) => void }) {
  const [supplierScorecard, setSupplierScorecard] = useState<{ suppliers: { supplier_name: string; composite_score: number; tier: string; on_time_delivery_pct: number; defect_rate_pct: number }[] } | null>(null);
  const [aging, setAging] = useState<{ total_inventory_value_usd: number; buckets: Record<string, { batches: number; value_usd: number }> } | null>(null);
  const [oee, setOee] = useState<{ oee: { availability_pct: number; performance_pct: number; quality_pct: number; oee_pct: number }; pareto_by_category: { category: string; minutes: number }[] } | null>(null);

  const summaryQuery = useQuery({ queryKey: ['summary'], queryFn: () => apiFetch<Summary>('/dashboard/summary') });

  const loadAllAnalytics = useMutation({
    mutationFn: async () => {
      const [sc, ag, dt] = await Promise.all([
        analyticsFetch<typeof supplierScorecard>('/analytics/supplier-performance', [
          { supplier_code: 'SUP-APEX', supplier_name: 'Apex Precision Metals Ltd', promised_date: '2026-04-10', delivered_date: '2026-04-09', ordered_qty: 200, received_qty: 200, defective_qty: 1 },
          { supplier_code: 'SUP-NOVA', supplier_name: 'Nova Industrial Bearings Co', promised_date: '2026-04-10', delivered_date: '2026-04-14', ordered_qty: 150, received_qty: 142, defective_qty: 4 },
        ]),
        analyticsFetch<typeof aging>('/analytics/inventory-aging?as_of=2026-05-01', [
          { sku: 'RM-STL-001', batch_code: 'LOT-STL-2026-001', received_date: '2026-03-10', remaining_qty: 100, unit_cost: 4.5 },
          { sku: 'RM-BRG-002', batch_code: 'LOT-BRG-2026-001', received_date: '2026-01-15', remaining_qty: 80, unit_cost: 8.2 },
          { sku: 'RM-LUB-003', batch_code: 'LOT-LUB-2026-001', received_date: '2026-04-22', remaining_qty: 40, unit_cost: 12.0 },
        ]),
        analyticsFetch<typeof oee>('/analytics/downtime', {
          total_scheduled_minutes: 480,
          ideal_cycle_output_units: 100,
          actual_output_units: 92,
          good_units: 89,
          events: [
            { work_center_code: 'WC-CNC-01', category: 'mechanical', duration_minutes: 45, planned: false },
            { work_center_code: 'WC-CNC-01', category: 'changeover', duration_minutes: 25, planned: false },
            { work_center_code: 'WC-ASM-01', category: 'planned_pm', duration_minutes: 20, planned: true },
          ],
        }),
      ]);
      return { sc, ag, dt };
    },
    onSuccess: ({ sc, ag, dt }) => {
      setSupplierScorecard(sc);
      setAging(ag);
      setOee(dt);
      toast('success', 'Loaded live analytics from FastAPI service.');
    },
    onError: (e: Error) => toast('error', e.message),
  });

  const s = summaryQuery.data;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Executive Operations & Analytics Dashboard</h2>
          <p className="text-xs text-slate-500">Live PostgreSQL/API KPIs combined with Python FastAPI analytics microservices.</p>
        </div>
        <button
          type="button"
          onClick={() => loadAllAnalytics.mutate()}
          disabled={loadAllAnalytics.isPending}
          className="rounded-lg bg-brand-600 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-60"
        >
          {loadAllAnalytics.isPending ? 'Loading Analytics…' : 'Refresh FastAPI Analytics Suite'}
        </button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard label="Inventory Valuation" value={`$${(s?.inventoryValueUsd ?? 0).toLocaleString()}`} hint="Live stock × unit cost" />
        <KpiCard label="Suppliers / Total POs" value={`${s?.totalSuppliers ?? 0} / ${s?.totalPurchaseOrders ?? 0}`} hint={`Open PO value: $${(s?.openPoValueUsd ?? 0).toLocaleString()}`} />
        <KpiCard label="Pending Approvals" value={s?.pendingApprovals ?? 0} hint="POs + escalated adjustments" tone={(s?.pendingApprovals ?? 0) > 0 ? 'warn' : 'good'} />
        <KpiCard label="Low-Stock Alerts" value={s?.lowStockItems ?? 0} hint="At or below reorder point" tone={(s?.lowStockItems ?? 0) > 0 ? 'danger' : 'good'} />
        <KpiCard label="Production Progress" value={`${s?.activeWorkOrders ?? 0} active`} hint={`${s?.completedWorkOrders ?? 0} completed WOs`} />
        <KpiCard label="Production Yield" value={`${s?.productionYieldPct ?? 100}%`} hint="Good / (Good + Scrap)" tone="good" />
        <KpiCard label="Quality Rejection Rate" value={`${s?.qualityRejectionRatePct ?? 0}%`} hint={`${s?.batchesPendingOrHold ?? 0} lots hold/pending QC`} tone={(s?.qualityRejectionRatePct ?? 0) > 5 ? 'danger' : 'default'} />
        <KpiCard label="Fulfillment / Downtime" value={`${s?.fulfillmentRatePct ?? 100}%`} hint={`Downtime: ${s?.downtimeMinutes ?? 0} min · DLQ: ${s?.deadLetterJobs ?? 0}`} />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <HorizontalBarChart
          title="Supplier Composite Score (FastAPI)"
          unit="/100"
          items={(supplierScorecard?.suppliers || []).map((x) => ({
            label: `${x.supplier_name} (${x.tier})`,
            value: x.composite_score,
            color: x.tier === 'preferred' ? 'bg-emerald-500' : x.tier === 'approved' ? 'bg-blue-500' : 'bg-red-500',
          }))}
        />
        <HorizontalBarChart
          title="Inventory Aging Value (FastAPI)"
          unit=" USD"
          items={aging ? Object.entries(aging.buckets).map(([k, v]) => ({
            label: k.replace(/_/g, ' '),
            value: v.value_usd,
            color: k === 'over_90_days' ? 'bg-red-500' : k === '61_90_days' ? 'bg-amber-500' : 'bg-brand-600',
          })) : []}
        />
        <HorizontalBarChart
          title="Downtime Pareto & OEE (FastAPI)"
          unit=" min"
          items={oee ? oee.pareto_by_category.map((p) => ({ label: p.category.replace(/_/g, ' '), value: p.minutes, color: 'bg-orange-500' })) : []}
        />
      </div>
      {oee && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 text-xs text-slate-700 shadow-sm">
          <strong>OEE Breakdown:</strong> Overall <strong>{oee.oee.oee_pct}%</strong> · Availability {oee.oee.availability_pct}% · Performance {oee.oee.performance_pct}% · Quality {oee.oee.quality_pct}%
        </div>
      )}
    </div>
  );
}

export function PlanningModule({ toast }: { toast: (kind: 'success' | 'error' | 'info', text: string) => void }) {
  const [tool, setTool] = useState<'mrp' | 'rop' | 'forecast' | 'capacity'>('mrp');
  const [demandQty, setDemandQty] = useState('15');
  const [horizonDays, setHorizonDays] = useState('30');
  const [forecastMethod, setForecastMethod] = useState<'sma' | 'wma' | 'exp_smoothing'>('exp_smoothing');
  const [result, setResult] = useState<Record<string, unknown> | null>(null);

  const runMutation = useMutation({
    mutationFn: async () => {
      if (tool === 'mrp') {
        return planningFetch<Record<string, unknown>>('/mrp/run', {
          horizon_days: Number(horizonDays),
          demand_orders: [{ order_id: 'SO-PLAN-1', finished_sku: 'FG-GBX-100', quantity: Number(demandQty), due_in_days: 10 }],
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
        });
      }
      if (tool === 'rop') {
        return planningFetch<Record<string, unknown>>('/planning/reorder-point', {
          sku: 'RM-STL-001', avg_daily_demand: 20, demand_std_dev: 4, lead_time_days: 9, lead_time_std_dev: 1, service_level: 0.95, ordering_cost: 120, annual_holding_cost_per_unit: 2.5,
        });
      }
      if (tool === 'forecast') {
        return planningFetch<Record<string, unknown>>('/planning/forecast', {
          sku: 'FG-GBX-100', historical_demand: [18, 22, 20, 26, 24, 29, 27, 32], horizon_periods: 4, method: forecastMethod, window: 3, alpha: 0.35,
        });
      }
      return planningFetch<Record<string, unknown>>('/planning/capacity', {
        planning_days: 5,
        work_centers: [
          { work_center_code: 'WC-CNC-01', daily_capacity_hours: 16, efficiency_pct: 88, required_hours: 78 },
          { work_center_code: 'WC-ASM-01', daily_capacity_hours: 16, efficiency_pct: 90, required_hours: 52 },
        ],
      });
    },
    onSuccess: (d) => {
      setResult(d);
      toast('success', `FastAPI ${tool.toUpperCase()} calculation complete.`);
    },
    onError: (e: Error) => toast('error', e.message),
  });

  const shortageItems = (result as { shortage_report?: { sku: string; shortage_qty: number; action: string; reason: string }[] })?.shortage_report;
  const assumptions = (result as { assumptions?: string[] })?.assumptions;

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-semibold text-slate-900">Material Requirement Planning (Python FastAPI)</h2>
        <p className="text-xs text-slate-500">MRP explosion, Reorder Point/EOQ, Demand Forecast Baseline & Capacity Bottleneck Analysis.</p>
      </div>

      <div className="flex flex-wrap gap-2">
        {[
          { id: 'mrp', label: 'MRP Explosion & Shortages' },
          { id: 'rop', label: 'Reorder Point & EOQ' },
          { id: 'forecast', label: 'Demand Forecast' },
          { id: 'capacity', label: 'Work-Center Capacity' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => { setTool(t.id as typeof tool); setResult(null); }}
            className={`rounded-lg px-3.5 py-2 text-xs font-semibold ${tool === t.id ? 'bg-brand-600 text-white' : 'bg-white text-slate-700 border border-slate-200'}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-4">
        {tool === 'mrp' && (
          <>
            <label className="text-xs text-slate-600">FG-GBX-100 Demand Qty
              <input type="number" min="1" value={demandQty} onChange={(e) => setDemandQty(e.target.value)} className="mt-1 block w-32 rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
            </label>
            <label className="text-xs text-slate-600">Horizon (days)
              <input type="number" min="1" value={horizonDays} onChange={(e) => setHorizonDays(e.target.value)} className="mt-1 block w-28 rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
            </label>
          </>
        )}
        {tool === 'forecast' && (
          <label className="text-xs text-slate-600">Method
            <select value={forecastMethod} onChange={(e) => setForecastMethod(e.target.value as typeof forecastMethod)} className="mt-1 block rounded-lg border border-slate-300 px-3 py-1.5 text-sm">
              <option value="exp_smoothing">Exponential Smoothing</option>
              <option value="wma">Weighted Moving Average</option>
              <option value="sma">Simple Moving Average</option>
            </select>
          </label>
        )}
        <button type="button" onClick={() => runMutation.mutate()} disabled={runMutation.isPending} className="rounded-lg bg-brand-600 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-700">
          {runMutation.isPending ? 'Computing…' : `Run ${tool.toUpperCase()}`}
        </button>
      </div>

      {shortageItems && shortageItems.length > 0 && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4">
          <h3 className="text-xs font-semibold uppercase text-red-800">Recommended Actions / Shortages</h3>
          <ul className="mt-2 space-y-1.5 text-xs text-red-900">
            {shortageItems.map((sh) => (
              <li key={sh.sku} className="flex flex-wrap items-center gap-2">
                <StatusBadge status="shortage" />
                <strong className="font-mono">{sh.sku}</strong>: short by <strong>{sh.shortage_qty}</strong> → <strong>{sh.action}</strong> ({sh.reason})
              </li>
            ))}
          </ul>
        </div>
      )}

      {assumptions && (
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <h3 className="text-xs font-semibold uppercase text-slate-600">Explainable Assumptions</h3>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-slate-700">
            {assumptions.map((a, idx) => <li key={idx}>{a}</li>)}
          </ul>
        </div>
      )}

      {result && (
        <pre className="max-h-96 overflow-auto rounded-xl bg-slate-900 p-4 text-xs text-slate-100">{JSON.stringify(result, null, 2)}</pre>
      )}
    </div>
  );
}
