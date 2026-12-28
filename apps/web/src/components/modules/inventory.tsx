'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api-client';
import { EmptyState, ErrorBanner, Modal, SkeletonTable, StatusBadge } from '@/components/ui';

interface StockBalance {
  id: string;
  sku: string;
  item_name: string;
  warehouse_code: string;
  bin_code: string;
  batch_id: string;
  batch_code: string;
  quality_status: string;
  on_hand_qty: number;
  reserved_qty: number;
  available_qty: number;
  base_uom: string;
}

interface LowStock {
  id: string;
  sku: string;
  name: string;
  available_released_qty: number;
  reorder_point: number;
  safety_stock: number;
  deficit: number;
  base_uom: string;
  severity: string;
}

interface LedgerRow {
  id: number;
  sku: string;
  batch_code: string;
  movement_type: string;
  qty_delta: number;
  reserved_delta: number;
  balance_after: number;
  reason: string;
  actor_name: string;
  created_at: string;
}

interface Adjustment {
  id: string;
  adjustment_number: string;
  sku: string;
  batch_code: string;
  qty_delta: number;
  estimated_value: number;
  reason_code: string;
  justification: string;
  status: string;
  requested_by_name: string;
}

interface PoOption {
  id: string;
  po_number: string;
  warehouse_id: string;
  status: string;
  lines: { id: string; sku: string; ordered_qty: number; received_qty: number; uom: string }[];
}

interface Warehouse { id: string; code: string; name: string; bins: { id: string; code: string; is_quarantine: number }[]; }

export function InventoryModule({
  role,
  toast,
}: {
  role: string;
  toast: (kind: 'success' | 'error' | 'info', text: string) => void;
}) {
  const qc = useQueryClient();
  const [subTab, setSubTab] = useState<'balances' | 'low_stock' | 'adjustments' | 'ledger' | 'warehouses'>('balances');
  const [showGrnModal, setShowGrnModal] = useState(false);
  const [showAdjModal, setShowAdjModal] = useState(false);
  const [traceCode, setTraceCode] = useState<string | null>(null);

  const [grnForm, setGrnForm] = useState({ poId: '', poLineId: '', binId: '', supplierDeliveryRef: 'DLV-2026-01', receivedQty: '10', damagedQty: '0', uom: 'kg', batchCode: `LOT-${Date.now().toString().slice(-5)}`, autoRelease: true });
  const [adjForm, setAdjForm] = useState({ batchId: '', qtyDelta: '-5', reasonCode: 'cycle_count', justification: '' });

  const stockQuery = useQuery({ queryKey: ['stock-balances'], queryFn: () => apiFetch<StockBalance[]>('/inventory/balances') });
  const lowStockQuery = useQuery({ queryKey: ['low-stock'], queryFn: () => apiFetch<LowStock[]>('/inventory/low-stock') });
  const ledgerQuery = useQuery({ queryKey: ['ledger'], queryFn: () => apiFetch<{ items: LedgerRow[] }>('/inventory/ledger?limit=50'), enabled: subTab === 'ledger' });
  const adjQuery = useQuery({ queryKey: ['adjustments'], queryFn: () => apiFetch<Adjustment[]>('/inventory/adjustments'), enabled: subTab === 'adjustments' });
  const whQuery = useQuery({ queryKey: ['warehouses'], queryFn: () => apiFetch<Warehouse[]>('/warehouses') });
  const posQuery = useQuery({ queryKey: ['purchase-orders-open'], queryFn: () => apiFetch<{ items: PoOption[] }>('/purchase-orders?limit=50') });
  const traceQuery = useQuery({
    queryKey: ['traceability', traceCode],
    queryFn: () => apiFetch<Record<string, unknown>>(`/batches/${encodeURIComponent(traceCode || '')}/traceability`),
    enabled: Boolean(traceCode),
  });

  const postGrn = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch('/goods-receipts', {
        method: 'POST',
        headers: { 'Idempotency-Key': `ui-grn-${body.supplierDeliveryRef}-${body.batchCode}` },
        body: JSON.stringify(body),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['stock-balances'] });
      qc.invalidateQueries({ queryKey: ['low-stock'] });
      qc.invalidateQueries({ queryKey: ['ledger'] });
      qc.invalidateQueries({ queryKey: ['summary'] });
      setShowGrnModal(false);
      toast('success', 'Goods receipt posted & inventory ledger updated.');
    },
    onError: (e: Error) => toast('error', e.message),
  });

  const createAdj = useMutation({
    mutationFn: (body: Record<string, unknown>) => apiFetch('/inventory/adjustments', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: (res: unknown) => {
      qc.invalidateQueries({ queryKey: ['adjustments'] });
      qc.invalidateQueries({ queryKey: ['stock-balances'] });
      qc.invalidateQueries({ queryKey: ['summary'] });
      setShowAdjModal(false);
      const status = (res as { status?: string })?.status;
      toast('success', status === 'approved' ? 'Adjustment applied within your limit.' : 'Adjustment escalated for approval (SoD).');
    },
    onError: (e: Error) => toast('error', e.message),
  });

  const resolveAdj = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'approve' | 'reject' }) =>
      apiFetch(`/inventory/adjustments/${id}/${action}`, { method: 'POST' }),
    onSuccess: (_d, v) => {
      qc.invalidateQueries({ queryKey: ['adjustments'] });
      qc.invalidateQueries({ queryKey: ['stock-balances'] });
      qc.invalidateQueries({ queryKey: ['summary'] });
      toast('success', `Adjustment ${v.action}d.`);
    },
    onError: (e: Error) => toast('error', e.message),
  });

  const reconcileMutation = useMutation({
    mutationFn: () => apiFetch<{ checkedBalances: number; consistent: boolean; mismatches: unknown[] }>('/inventory/reconcile'),
    onSuccess: (r) => toast(r.consistent ? 'success' : 'error', r.consistent ? `Reconciled ${r.checkedBalances} balances: 0 drift.` : `ALERT: ${r.mismatches.length} mismatch(es) found!`),
    onError: (e: Error) => toast('error', e.message),
  });

  const receivablePos = (posQuery.data?.items || []).filter((p) => ['approved', 'acknowledged', 'partially_received'].includes(p.status));
  const selectedPo = receivablePos.find((p) => p.id === grnForm.poId);
  const canReceive = ['warehouse_operator', 'finance_officer'].includes(role);
  const canAdjust = ['warehouse_operator', 'production_planner', 'finance_officer'].includes(role);

  function submitGrn(e: FormEvent) {
    e.preventDefault();
    postGrn.mutate({
      poId: grnForm.poId,
      supplierDeliveryRef: grnForm.supplierDeliveryRef,
      lines: [{
        poLineId: grnForm.poLineId,
        binId: grnForm.binId,
        receivedQty: Number(grnForm.receivedQty),
        damagedQty: Number(grnForm.damagedQty || 0),
        uom: grnForm.uom,
        batchCode: grnForm.batchCode,
        autoRelease: grnForm.autoRelease,
      }],
    });
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Warehouse, GRN & Inventory Ledger</h2>
          <p className="text-xs text-slate-500">Idempotent receiving, damaged quarantine, low-stock alerts, SoD adjustments & append-only ledger.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => reconcileMutation.mutate()} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">
            Reconcile Ledger
          </button>
          {canAdjust && (
            <button type="button" onClick={() => { setAdjForm((f) => ({ ...f, batchId: stockQuery.data?.[0]?.batch_id || '' })); setShowAdjModal(true); }} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">
              + Stock Adjustment
            </button>
          )}
          {canReceive && (
            <button
              type="button"
              onClick={() => {
                const po = receivablePos[0];
                const wh = whQuery.data?.find((w) => w.id === po?.warehouse_id) || whQuery.data?.[0];
                setGrnForm((f) => ({
                  ...f,
                  poId: po?.id || '',
                  poLineId: po?.lines?.[0]?.id || '',
                  uom: po?.lines?.[0]?.uom || 'kg',
                  binId: wh?.bins?.[0]?.id || '',
                  batchCode: `LOT-${Date.now().toString().slice(-5)}`,
                }));
                setShowGrnModal(true);
              }}
              className="rounded-lg bg-brand-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-700"
            >
              + Post Goods Receipt (GRN)
            </button>
          )}
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        {[
          { id: 'balances', label: 'Stock Balances' },
          { id: 'low_stock', label: `Low-Stock Alerts (${lowStockQuery.data?.length ?? 0})` },
          { id: 'adjustments', label: 'Adjustments & Approvals' },
          { id: 'ledger', label: 'Immutable Ledger' },
          { id: 'warehouses', label: 'Warehouses & Bins' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubTab(t.id as typeof subTab)}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium ${subTab === t.id ? 'bg-brand-600 text-white' : 'bg-white text-slate-700 hover:bg-slate-100'}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {subTab === 'balances' && (
        stockQuery.isLoading ? <SkeletonTable rows={4} cols={7} /> :
        stockQuery.isError ? <ErrorBanner message={(stockQuery.error as Error).message} /> : (
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">SKU / Item</th>
                  <th className="px-4 py-3">Batch</th>
                  <th className="px-4 py-3">Location</th>
                  <th className="px-4 py-3">On Hand</th>
                  <th className="px-4 py-3">Reserved</th>
                  <th className="px-4 py-3">Available</th>
                  <th className="px-4 py-3">QC Status</th>
                  <th className="px-4 py-3 text-right">Trace</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {stockQuery.data?.map((sb) => (
                  <tr key={sb.id}>
                    <td className="px-4 py-3"><div className="font-medium text-slate-900">{sb.sku}</div><div className="text-xs text-slate-500">{sb.item_name}</div></td>
                    <td className="px-4 py-3 font-mono text-xs">{sb.batch_code}</td>
                    <td className="px-4 py-3 text-xs">{sb.warehouse_code} / {sb.bin_code}</td>
                    <td className="px-4 py-3 tabular-nums">{sb.on_hand_qty} {sb.base_uom}</td>
                    <td className="px-4 py-3 tabular-nums">{sb.reserved_qty}</td>
                    <td className="px-4 py-3 font-semibold tabular-nums">{sb.available_qty}</td>
                    <td className="px-4 py-3"><StatusBadge status={sb.quality_status} /></td>
                    <td className="px-4 py-3 text-right">
                      <button type="button" onClick={() => setTraceCode(sb.batch_code)} className="text-xs font-semibold text-brand-700 hover:underline">Genealogy</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}

      {subTab === 'low_stock' && (
        lowStockQuery.data && lowStockQuery.data.length === 0 ? (
          <EmptyState title="All items above reorder point" description="No low-stock alerts right now." />
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase text-slate-500">
                <tr><th className="px-4 py-3">SKU</th><th className="px-4 py-3">Available</th><th className="px-4 py-3">Reorder Pt</th><th className="px-4 py-3">Deficit</th><th className="px-4 py-3">Severity</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {lowStockQuery.data?.map((l) => (
                  <tr key={l.id}>
                    <td className="px-4 py-3 font-medium">{l.sku} <span className="text-xs text-slate-500">{l.name}</span></td>
                    <td className="px-4 py-3 tabular-nums">{l.available_released_qty} {l.base_uom}</td>
                    <td className="px-4 py-3 tabular-nums">{l.reorder_point}</td>
                    <td className="px-4 py-3 font-semibold text-red-700 tabular-nums">{l.deficit} {l.base_uom}</td>
                    <td className="px-4 py-3"><StatusBadge status={l.severity} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}

      {subTab === 'adjustments' && (
        adjQuery.data && adjQuery.data.length === 0 ? (
          <EmptyState title="No stock adjustments" description="Submit cycle count or shrinkage adjustments with full audit trail." />
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase text-slate-500">
                <tr><th className="px-4 py-3">Adj #</th><th className="px-4 py-3">SKU / Batch</th><th className="px-4 py-3">Delta</th><th className="px-4 py-3">Value</th><th className="px-4 py-3">Status</th><th className="px-4 py-3 text-right">Action</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {adjQuery.data?.map((a) => (
                  <tr key={a.id}>
                    <td className="px-4 py-3 font-mono text-xs">{a.adjustment_number}</td>
                    <td className="px-4 py-3 text-xs">{a.sku} · {a.batch_code}</td>
                    <td className="px-4 py-3 font-semibold tabular-nums">{a.qty_delta > 0 ? `+${a.qty_delta}` : a.qty_delta}</td>
                    <td className="px-4 py-3 tabular-nums">${Number(a.estimated_value).toLocaleString()}</td>
                    <td className="px-4 py-3"><StatusBadge status={a.status} /></td>
                    <td className="px-4 py-3 text-right">
                      {a.status === 'pending_approval' && ['finance_officer', 'production_planner'].includes(role) && (
                        <div className="inline-flex gap-1.5">
                          <button type="button" onClick={() => resolveAdj.mutate({ id: a.id, action: 'approve' })} className="rounded bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white">Approve</button>
                          <button type="button" onClick={() => resolveAdj.mutate({ id: a.id, action: 'reject' })} className="rounded bg-red-600 px-2 py-1 text-[11px] font-semibold text-white">Reject</button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}

      {subTab === 'ledger' && (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-slate-50 text-left font-semibold uppercase text-slate-500">
              <tr><th className="px-4 py-3">ID</th><th className="px-4 py-3">Movement</th><th className="px-4 py-3">SKU / Batch</th><th className="px-4 py-3">Qty Δ</th><th className="px-4 py-3">Bal After</th><th className="px-4 py-3">Actor / Reason</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {ledgerQuery.data?.items.map((l) => (
                <tr key={l.id}>
                  <td className="px-4 py-2 font-mono text-slate-500">#{l.id}</td>
                  <td className="px-4 py-2"><StatusBadge status={l.movement_type} /></td>
                  <td className="px-4 py-2">{l.sku} · <span className="font-mono">{l.batch_code}</span></td>
                  <td className="px-4 py-2 font-semibold tabular-nums">{l.qty_delta > 0 ? `+${l.qty_delta}` : l.qty_delta}</td>
                  <td className="px-4 py-2 tabular-nums">{l.balance_after}</td>
                  <td className="px-4 py-2 text-slate-600">{l.actor_name} — {l.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {subTab === 'warehouses' && (
        <div className="grid gap-4 sm:grid-cols-2">
          {whQuery.data?.map((w) => (
            <div key={w.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="font-semibold text-slate-900">{w.code} — {w.name}</div>
              <div className="mt-2 flex flex-wrap gap-2">
                {w.bins.map((b) => (
                  <span key={b.id} className={`rounded-md px-2.5 py-1 font-mono text-xs ${b.is_quarantine ? 'bg-orange-50 text-orange-800 ring-1 ring-orange-200' : 'bg-slate-100 text-slate-700'}`}>
                    {b.code}{b.is_quarantine ? ' (Quarantine)' : ''}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* GRN Modal */}
      <Modal open={showGrnModal} title="Post Goods Receipt Note (GRN)" onClose={() => setShowGrnModal(false)}>
        <form onSubmit={submitGrn} className="space-y-3 text-xs">
          <select required value={grnForm.poId} onChange={(e) => {
            const po = receivablePos.find((p) => p.id === e.target.value);
            setGrnForm({ ...grnForm, poId: e.target.value, poLineId: po?.lines?.[0]?.id || '', uom: po?.lines?.[0]?.uom || 'kg' });
          }} className="w-full rounded-lg border border-slate-300 px-3 py-2">
            <option value="">Select Receivable PO</option>
            {receivablePos.map((p) => <option key={p.id} value={p.id}>{p.po_number} ({p.status})</option>)}
          </select>
          <select required value={grnForm.poLineId} onChange={(e) => setGrnForm({ ...grnForm, poLineId: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2">
            <option value="">Select PO Line</option>
            {selectedPo?.lines?.map((l) => <option key={l.id} value={l.id}>{l.sku} — ordered {l.ordered_qty} {l.uom} (received {l.received_qty})</option>)}
          </select>
          <div className="grid grid-cols-2 gap-3">
            <input required placeholder="Delivery Ref" value={grnForm.supplierDeliveryRef} onChange={(e) => setGrnForm({ ...grnForm, supplierDeliveryRef: e.target.value })} className="rounded-lg border border-slate-300 px-3 py-2" />
            <input required placeholder="Batch Code" value={grnForm.batchCode} onChange={(e) => setGrnForm({ ...grnForm, batchCode: e.target.value })} className="rounded-lg border border-slate-300 px-3 py-2 font-mono" />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <input required type="number" step="0.01" min="0.01" placeholder="Received Qty" value={grnForm.receivedQty} onChange={(e) => setGrnForm({ ...grnForm, receivedQty: e.target.value })} className="rounded-lg border border-slate-300 px-3 py-2" />
            <input type="number" step="0.01" min="0" placeholder="Damaged Qty" value={grnForm.damagedQty} onChange={(e) => setGrnForm({ ...grnForm, damagedQty: e.target.value })} className="rounded-lg border border-slate-300 px-3 py-2" />
            <select value={grnForm.binId} onChange={(e) => setGrnForm({ ...grnForm, binId: e.target.value })} className="rounded-lg border border-slate-300 px-3 py-2">
              {whQuery.data?.flatMap((w) => w.bins.map((b) => <option key={b.id} value={b.id}>{w.code}/{b.code}</option>))}
            </select>
          </div>
          <label className="flex items-center gap-2 text-slate-700">
            <input type="checkbox" checked={grnForm.autoRelease} onChange={(e) => setGrnForm({ ...grnForm, autoRelease: e.target.checked })} />
            Auto-release good qty (damaged qty always goes to quarantine)
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setShowGrnModal(false)} className="rounded-lg border px-3 py-2">Cancel</button>
            <button type="submit" disabled={postGrn.isPending} className="rounded-lg bg-brand-600 px-4 py-2 font-semibold text-white">{postGrn.isPending ? 'Posting…' : 'Post GRN'}</button>
          </div>
        </form>
      </Modal>

      {/* Stock Adjustment Modal */}
      <Modal open={showAdjModal} title="Request Stock Adjustment" onClose={() => setShowAdjModal(false)}>
        <form onSubmit={(e) => { e.preventDefault(); createAdj.mutate({ ...adjForm, qtyDelta: Number(adjForm.qtyDelta) }); }} className="space-y-3 text-xs">
          <select required value={adjForm.batchId} onChange={(e) => setAdjForm({ ...adjForm, batchId: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2">
            <option value="">Select Batch</option>
            {stockQuery.data?.map((s) => <option key={s.id} value={s.batch_id}>{s.sku} · {s.batch_code} (on hand {s.on_hand_qty})</option>)}
          </select>
          <div className="grid grid-cols-2 gap-3">
            <input required type="number" step="0.01" placeholder="Qty Delta (+/-)" value={adjForm.qtyDelta} onChange={(e) => setAdjForm({ ...adjForm, qtyDelta: e.target.value })} className="rounded-lg border border-slate-300 px-3 py-2" />
            <select value={adjForm.reasonCode} onChange={(e) => setAdjForm({ ...adjForm, reasonCode: e.target.value })} className="rounded-lg border border-slate-300 px-3 py-2">
              {['cycle_count', 'damage', 'shrinkage', 'found_stock', 'expired', 'reconciliation'].map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </div>
          <input required placeholder="Justification (required for audit)" value={adjForm.justification} onChange={(e) => setAdjForm({ ...adjForm, justification: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2" />
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setShowAdjModal(false)} className="rounded-lg border px-3 py-2">Cancel</button>
            <button type="submit" disabled={createAdj.isPending} className="rounded-lg bg-brand-600 px-4 py-2 font-semibold text-white">Submit Adjustment</button>
          </div>
        </form>
      </Modal>

      {/* Traceability Modal */}
      <Modal open={Boolean(traceCode)} title={`Batch Genealogy: ${traceCode || ''}`} onClose={() => setTraceCode(null)}>
        {traceQuery.isLoading ? <p className="text-xs text-slate-500">Loading genealogy…</p> : (
          <pre className="max-h-96 overflow-auto rounded-lg bg-slate-900 p-3 text-[11px] text-slate-100">{JSON.stringify(traceQuery.data, null, 2)}</pre>
        )}
      </Modal>
    </div>
  );
}
