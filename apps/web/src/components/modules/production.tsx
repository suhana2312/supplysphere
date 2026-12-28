'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api-client';
import { ConfirmDialog, EmptyState, ErrorBanner, Modal, SkeletonTable, StatusBadge } from '@/components/ui';

interface Bom {
  id: string;
  bom_code: string;
  finished_sku: string;
  finished_name: string;
  version: number;
  status: string;
  output_qty: number;
  lines: { id: string; sku: string; item_name: string; qty_per_output: number; uom: string; scrap_factor_pct: number }[];
}

interface WorkOrder {
  id: string;
  wo_number: string;
  finished_sku: string;
  bom_code: string;
  bom_version: number;
  work_center_code: string;
  planned_qty: number;
  produced_qty: number;
  scrap_qty: number;
  status: string;
}

interface WorkCenter { id: string; code: string; name: string; }
interface Warehouse { id: string; code: string; type: string; bins: { id: string; code: string }[]; }
interface DowntimeEvent { id: string; work_center_code: string; category: string; duration_minutes: number; root_cause: string; reported_by_name: string; started_at: string; }

export function ProductionModule({
  role,
  toast,
}: {
  role: string;
  toast: (kind: 'success' | 'error' | 'info', text: string) => void;
}) {
  const qc = useQueryClient();
  const [showWoModal, setShowWoModal] = useState(false);
  const [completeTarget, setCompleteTarget] = useState<WorkOrder | null>(null);
  const [confirmCancel, setConfirmCancel] = useState<WorkOrder | null>(null);
  const [bomCheck, setBomCheck] = useState<Record<string, unknown> | null>(null);
  const [showDowntimeModal, setShowDowntimeModal] = useState(false);

  const [woForm, setWoForm] = useState({ finishedItemId: '', bomId: '', workCenterId: '', warehouseId: '', plannedQty: '2', scheduledStart: '2026-12-29T08:00:00Z', scheduledEnd: '2026-12-30T17:00:00Z' });
  const [compForm, setCompForm] = useState({ producedQty: '2', scrapQty: '0', targetBinId: '', outputBatchCode: '' });
  const [dtForm, setDtForm] = useState({ workCenterId: '', category: 'mechanical', durationMinutes: '30', rootCause: '' });

  const bomsQuery = useQuery({ queryKey: ['boms'], queryFn: () => apiFetch<Bom[]>('/boms') });
  const woQuery = useQuery({ queryKey: ['work-orders'], queryFn: () => apiFetch<{ items: WorkOrder[] }>('/work-orders?limit=50') });
  const wcQuery = useQuery({ queryKey: ['work-centers'], queryFn: () => apiFetch<WorkCenter[]>('/work-centers') });
  const whQuery = useQuery({ queryKey: ['warehouses'], queryFn: () => apiFetch<Warehouse[]>('/warehouses') });
  const dtQuery = useQuery({ queryKey: ['downtime'], queryFn: () => apiFetch<DowntimeEvent[]>('/downtime') });
  const itemsQuery = useQuery({ queryKey: ['items'], queryFn: () => apiFetch<{ items: { id: string; sku: string; category: string }[] }>('/items?limit=100') });

  const createWo = useMutation({
    mutationFn: (body: Record<string, unknown>) => apiFetch('/work-orders', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['work-orders'] });
      qc.invalidateQueries({ queryKey: ['summary'] });
      setShowWoModal(false);
      toast('success', 'Work order created.');
    },
    onError: (e: Error) => toast('error', e.message),
  });

  const woAction = useMutation({
    mutationFn: ({ id, action, body }: { id: string; action: 'reserve' | 'release' | 'complete' | 'cancel'; body?: Record<string, unknown> }) =>
      apiFetch(`/work-orders/${id}/${action}`, { method: 'POST', body: JSON.stringify(body || {}) }),
    onSuccess: (_d, vars) => {
      qc.invalidateQueries({ queryKey: ['work-orders'] });
      qc.invalidateQueries({ queryKey: ['stock-balances'] });
      qc.invalidateQueries({ queryKey: ['summary'] });
      setCompleteTarget(null);
      toast('success', `Work order ${vars.action} succeeded.`);
    },
    onError: (e: Error) => toast('error', e.message),
  });

  const validateBom = useMutation({
    mutationFn: ({ id, qty }: { id: string; qty: number }) => apiFetch<Record<string, unknown>>(`/boms/${id}/validate`, { method: 'POST', body: JSON.stringify({ plannedQty: qty }) }),
    onSuccess: (r) => {
      setBomCheck(r);
      toast(r.valid ? 'success' : 'error', r.valid ? 'BOM valid — sufficient released stock.' : 'BOM shortage detected.');
    },
    onError: (e: Error) => toast('error', e.message),
  });

  const logDowntime = useMutation({
    mutationFn: (body: Record<string, unknown>) => apiFetch('/downtime', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['downtime'] });
      qc.invalidateQueries({ queryKey: ['summary'] });
      setShowDowntimeModal(false);
      toast('success', 'Downtime event logged.');
    },
    onError: (e: Error) => toast('error', e.message),
  });

  const canPlan = ['production_planner', 'finance_officer'].includes(role);
  const canOperate = ['production_planner', 'warehouse_operator'].includes(role);

  function openNewWo() {
    const activeBom = bomsQuery.data?.find((b) => b.status === 'active');
    const fgItem = itemsQuery.data?.items.find((i) => i.sku === activeBom?.finished_sku);
    const fgWh = whQuery.data?.find((w) => w.type === 'finished_goods') || whQuery.data?.[0];
    setWoForm((f) => ({
      ...f,
      finishedItemId: fgItem?.id || '',
      bomId: activeBom?.id || '',
      workCenterId: wcQuery.data?.[0]?.id || '',
      warehouseId: fgWh?.id || '',
    }));
    setShowWoModal(true);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Production Work Orders, BOMs & Downtime</h2>
          <p className="text-xs text-slate-500">Atomic FIFO reservations prevent over-allocation and block releasing short WOs.</p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => { setDtForm((f) => ({ ...f, workCenterId: wcQuery.data?.[0]?.id || '' })); setShowDowntimeModal(true); }} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">
            + Log Downtime
          </button>
          {canPlan && (
            <button type="button" onClick={openNewWo} className="rounded-lg bg-brand-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-700">
              + New Work Order
            </button>
          )}
        </div>
      </div>

      {/* Work Orders Table */}
      {woQuery.isLoading ? <SkeletonTable rows={3} cols={6} /> : woQuery.isError ? <ErrorBanner message={(woQuery.error as Error).message} /> :
        woQuery.data && woQuery.data.items.length === 0 ? (
          <EmptyState title="No work orders yet" description="Create a work order to test atomic material reservation, release, and batch completion." />
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase text-slate-500">
                <tr><th className="px-4 py-3">WO #</th><th className="px-4 py-3">Item / BOM</th><th className="px-4 py-3">Work Center</th><th className="px-4 py-3">Qty (Plan/Done)</th><th className="px-4 py-3">Status</th><th className="px-4 py-3 text-right">Actions</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {woQuery.data?.items.map((wo) => (
                  <tr key={wo.id}>
                    <td className="px-4 py-3 font-mono text-xs font-semibold">{wo.wo_number}</td>
                    <td className="px-4 py-3 text-xs">{wo.finished_sku} · {wo.bom_code} v{wo.bom_version}</td>
                    <td className="px-4 py-3 text-xs">{wo.work_center_code}</td>
                    <td className="px-4 py-3 tabular-nums">{wo.planned_qty} / {wo.produced_qty}</td>
                    <td className="px-4 py-3"><StatusBadge status={wo.status} /></td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex gap-1.5">
                        {canOperate && wo.status === 'planned' && (
                          <button type="button" onClick={() => woAction.mutate({ id: wo.id, action: 'reserve' })} className="rounded bg-blue-600 px-2 py-1 text-[11px] font-semibold text-white">Reserve</button>
                        )}
                        {role === 'production_planner' && wo.status === 'reserved' && (
                          <button type="button" onClick={() => woAction.mutate({ id: wo.id, action: 'release' })} className="rounded bg-indigo-600 px-2 py-1 text-[11px] font-semibold text-white">Release</button>
                        )}
                        {canOperate && ['released', 'in_progress'].includes(wo.status) && (
                          <button
                            type="button"
                            onClick={() => {
                              const fgBin = whQuery.data?.find((w) => w.type === 'finished_goods')?.bins?.[0]?.id || '';
                              setCompForm({ producedQty: String(wo.planned_qty), scrapQty: '0', targetBinId: fgBin, outputBatchCode: `FG-${wo.wo_number}` });
                              setCompleteTarget(wo);
                            }}
                            className="rounded bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white"
                          >
                            Complete
                          </button>
                        )}
                        {canPlan && ['planned', 'reserved'].includes(wo.status) && (
                          <button type="button" onClick={() => setConfirmCancel(wo)} className="rounded bg-red-600 px-2 py-1 text-[11px] font-semibold text-white">Cancel</button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

      {/* BOMs */}
      <section className="space-y-3">
        <h3 className="text-sm font-semibold text-slate-900">Bills of Materials (Versioned)</h3>
        <div className="grid gap-4 md:grid-cols-2">
          {bomsQuery.data?.map((bom) => (
            <div key={bom.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-semibold text-slate-900">{bom.bom_code} <span className="text-xs text-slate-500">v{bom.version}</span></div>
                  <div className="text-xs text-slate-500">{bom.finished_sku} — {bom.finished_name}</div>
                </div>
                <StatusBadge status={bom.status} />
              </div>
              <ul className="mt-3 space-y-1 border-t border-slate-100 pt-2 text-xs text-slate-700">
                {bom.lines.map((l) => (
                  <li key={l.id} className="flex justify-between">
                    <span>{l.sku} ({l.item_name})</span>
                    <span className="font-mono">{l.qty_per_output} {l.uom} {l.scrap_factor_pct > 0 ? `(+${l.scrap_factor_pct}% scrap)` : ''}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-3 flex justify-end gap-2">
                <button type="button" onClick={() => validateBom.mutate({ id: bom.id, qty: 5 })} className="rounded border border-slate-300 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50">
                  Check Availability (5×)
                </button>
              </div>
            </div>
          ))}
        </div>
        {bomCheck && <pre className="overflow-auto rounded-xl bg-slate-900 p-4 text-xs text-slate-100">{JSON.stringify(bomCheck, null, 2)}</pre>}
      </section>

      {/* Downtime Log */}
      <section className="space-y-3">
        <h3 className="text-sm font-semibold text-slate-900">Equipment Downtime Log</h3>
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-slate-50 text-left font-semibold uppercase text-slate-500">
              <tr><th className="px-4 py-2.5">Work Center</th><th className="px-4 py-2.5">Category</th><th className="px-4 py-2.5">Minutes</th><th className="px-4 py-2.5">Root Cause</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {dtQuery.data?.map((d) => (
                <tr key={d.id}>
                  <td className="px-4 py-2.5 font-mono">{d.work_center_code}</td>
                  <td className="px-4 py-2.5"><StatusBadge status={d.category} /></td>
                  <td className="px-4 py-2.5 font-semibold tabular-nums">{d.duration_minutes} min</td>
                  <td className="px-4 py-2.5 text-slate-600">{d.root_cause}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Create WO Modal */}
      <Modal open={showWoModal} title="Create Production Work Order" onClose={() => setShowWoModal(false)}>
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); createWo.mutate({ ...woForm, plannedQty: Number(woForm.plannedQty) }); }} className="space-y-3 text-xs">
          <select required value={woForm.bomId} onChange={(e) => setWoForm({ ...woForm, bomId: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2">
            {bomsQuery.data?.filter((b) => b.status === 'active').map((b) => <option key={b.id} value={b.id}>{b.bom_code} v{b.version} — {b.finished_sku}</option>)}
          </select>
          <div className="grid grid-cols-2 gap-3">
            <select required value={woForm.workCenterId} onChange={(e) => setWoForm({ ...woForm, workCenterId: e.target.value })} className="rounded-lg border border-slate-300 px-3 py-2">
              {wcQuery.data?.map((wc) => <option key={wc.id} value={wc.id}>{wc.code} — {wc.name}</option>)}
            </select>
            <input required type="number" min="1" placeholder="Planned Qty" value={woForm.plannedQty} onChange={(e) => setWoForm({ ...woForm, plannedQty: e.target.value })} className="rounded-lg border border-slate-300 px-3 py-2" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setShowWoModal(false)} className="rounded-lg border px-3 py-2">Cancel</button>
            <button type="submit" disabled={createWo.isPending} className="rounded-lg bg-brand-600 px-4 py-2 font-semibold text-white">Create Work Order</button>
          </div>
        </form>
      </Modal>

      {/* Complete WO Modal */}
      <Modal open={Boolean(completeTarget)} title={`Complete ${completeTarget?.wo_number || ''}`} onClose={() => setCompleteTarget(null)}>
        <form onSubmit={(e) => {
          e.preventDefault();
          if (completeTarget) woAction.mutate({ id: completeTarget.id, action: 'complete', body: { producedQty: Number(compForm.producedQty), scrapQty: Number(compForm.scrapQty), targetBinId: compForm.targetBinId, outputBatchCode: compForm.outputBatchCode } });
        }} className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <input required type="number" min="1" placeholder="Produced Qty" value={compForm.producedQty} onChange={(e) => setCompForm({ ...compForm, producedQty: e.target.value })} className="rounded-lg border border-slate-300 px-3 py-2" />
            <input type="number" min="0" placeholder="Scrap Qty" value={compForm.scrapQty} onChange={(e) => setCompForm({ ...compForm, scrapQty: e.target.value })} className="rounded-lg border border-slate-300 px-3 py-2" />
          </div>
          <input required placeholder="Output FG Batch Code" value={compForm.outputBatchCode} onChange={(e) => setCompForm({ ...compForm, outputBatchCode: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono" />
          <select required value={compForm.targetBinId} onChange={(e) => setCompForm({ ...compForm, targetBinId: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2">
            {whQuery.data?.flatMap((w) => w.bins.map((b) => <option key={b.id} value={b.id}>{w.code}/{b.code}</option>))}
          </select>
          <p className="text-[11px] text-slate-500">Output batch enters <strong>pending QC</strong> and cannot be dispatched until released by Quality Inspector.</p>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setCompleteTarget(null)} className="rounded-lg border px-3 py-2">Cancel</button>
            <button type="submit" disabled={woAction.isPending} className="rounded-lg bg-emerald-600 px-4 py-2 font-semibold text-white">Complete & Receive FG</button>
          </div>
        </form>
      </Modal>

      {/* Log Downtime Modal */}
      <Modal open={showDowntimeModal} title="Log Equipment Downtime" onClose={() => setShowDowntimeModal(false)}>
        <form onSubmit={(e) => { e.preventDefault(); logDowntime.mutate({ ...dtForm, durationMinutes: Number(dtForm.durationMinutes) }); }} className="space-y-3 text-xs">
          <select required value={dtForm.workCenterId} onChange={(e) => setDtForm({ ...dtForm, workCenterId: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2">
            {wcQuery.data?.map((wc) => <option key={wc.id} value={wc.id}>{wc.code} — {wc.name}</option>)}
          </select>
          <div className="grid grid-cols-2 gap-3">
            <select value={dtForm.category} onChange={(e) => setDtForm({ ...dtForm, category: e.target.value })} className="rounded-lg border border-slate-300 px-3 py-2">
              {['mechanical', 'electrical', 'material_shortage', 'changeover', 'quality_hold', 'planned_pm'].map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            <input required type="number" min="1" placeholder="Duration (min)" value={dtForm.durationMinutes} onChange={(e) => setDtForm({ ...dtForm, durationMinutes: e.target.value })} className="rounded-lg border border-slate-300 px-3 py-2" />
          </div>
          <input required placeholder="Root cause description" value={dtForm.rootCause} onChange={(e) => setDtForm({ ...dtForm, rootCause: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2" />
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setShowDowntimeModal(false)} className="rounded-lg border px-3 py-2">Cancel</button>
            <button type="submit" disabled={logDowntime.isPending} className="rounded-lg bg-brand-600 px-4 py-2 font-semibold text-white">Save Event</button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(confirmCancel)}
        title={`Cancel ${confirmCancel?.wo_number || ''}?`}
        description="Any reserved raw materials will be released back to available stock and recorded in the ledger."
        confirmLabel="Cancel WO"
        destructive
        onCancel={() => setConfirmCancel(null)}
        onConfirm={() => { if (confirmCancel) woAction.mutate({ id: confirmCancel.id, action: 'cancel', body: { reason: 'Cancelled via ERP console' } }); setConfirmCancel(null); }}
      />
    </div>
  );
}
