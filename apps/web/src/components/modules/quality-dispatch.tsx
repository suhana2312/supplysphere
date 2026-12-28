'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api-client';
import { EmptyState, Modal, SkeletonTable, StatusBadge } from '@/components/ui';

interface Batch {
  id: string;
  batch_code: string;
  sku: string;
  item_name: string;
  quality_status: string;
  available_qty: number;
  warehouse_id: string;
  warehouse_code: string;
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
  notes: string;
  inspected_at: string;
}

interface DispatchRow {
  id: string;
  dispatch_number: string;
  customer_name: string;
  destination: string;
  carrier_code: string;
  tracking_number: string | null;
  status: string;
  warehouse_code: string;
}

export function QualityModule({ role, toast }: { role: string; toast: (kind: 'success' | 'error' | 'info', text: string) => void }) {
  const qc = useQueryClient();
  const [showModal, setShowModal] = useState(false);
  const [form, setForm] = useState({
    batchId: '', inspectionType: 'final', sampleSize: '4', defectCount: '0', disposition: 'passed',
    visualOk: true, dimensionOk: true, certAttached: true, notes: '',
  });

  const batchesQuery = useQuery({ queryKey: ['batches'], queryFn: () => apiFetch<Batch[]>('/batches') });
  const inspQuery = useQuery({ queryKey: ['inspections'], queryFn: () => apiFetch<{ items: Inspection[] }>('/quality/inspections?limit=50') });

  const createInsp = useMutation({
    mutationFn: (body: Record<string, unknown>) => apiFetch('/quality/inspections', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['inspections'] });
      qc.invalidateQueries({ queryKey: ['batches'] });
      qc.invalidateQueries({ queryKey: ['stock-balances'] });
      qc.invalidateQueries({ queryKey: ['summary'] });
      setShowModal(false);
      toast('success', 'Quality inspection recorded & batch status updated.');
    },
    onError: (e: Error) => toast('error', e.message),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    createInsp.mutate({
      batchId: form.batchId,
      inspectionType: form.inspectionType,
      sampleSize: Number(form.sampleSize),
      defectCount: Number(form.defectCount),
      disposition: form.disposition,
      notes: form.notes,
      measurements: {
        checklist: { visualCheck: form.visualOk, dimensionalTolerance: form.dimensionOk, certificateOfAnalysis: form.certAttached },
      },
    });
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Quality Management & Hold / Release Gate</h2>
          <p className="text-xs text-slate-500">Only Quality Inspectors may release batches; held/rejected batches cannot be dispatched.</p>
        </div>
        {role === 'quality_inspector' && (
          <button
            type="button"
            onClick={() => { setForm((f) => ({ ...f, batchId: batchesQuery.data?.[0]?.id || '' })); setShowModal(true); }}
            className="rounded-lg bg-brand-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-700"
          >
            + Record Inspection
          </button>
        )}
      </div>

      {inspQuery.isLoading ? <SkeletonTable rows={3} cols={6} /> : inspQuery.data && inspQuery.data.items.length === 0 ? (
        <EmptyState title="No quality inspections yet" description="Sign in as Quality Inspector to inspect pending/quarantined lots and release finished goods." />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase text-slate-500">
              <tr><th className="px-4 py-3">QC #</th><th className="px-4 py-3">Batch / SKU</th><th className="px-4 py-3">Type</th><th className="px-4 py-3">Defects / Sample</th><th className="px-4 py-3">Disposition</th><th className="px-4 py-3">Inspector</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {inspQuery.data?.items.map((q) => (
                <tr key={q.id}>
                  <td className="px-4 py-3 font-mono text-xs">{q.inspection_number}</td>
                  <td className="px-4 py-3 text-xs"><span className="font-mono font-semibold">{q.batch_code}</span> · {q.sku}</td>
                  <td className="px-4 py-3 text-xs">{q.inspection_type}</td>
                  <td className="px-4 py-3 tabular-nums">{q.defect_count} / {q.sample_size}</td>
                  <td className="px-4 py-3"><StatusBadge status={q.disposition} /></td>
                  <td className="px-4 py-3 text-xs text-slate-600">{q.inspector_name}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={showModal} title="Record Quality Inspection Checklist" onClose={() => setShowModal(false)}>
        <form onSubmit={submit} className="space-y-3 text-xs">
          <select required value={form.batchId} onChange={(e) => setForm({ ...form, batchId: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2">
            <option value="">Select Batch</option>
            {batchesQuery.data?.map((b) => <option key={b.id} value={b.id}>{b.batch_code} · {b.sku} ({b.quality_status})</option>)}
          </select>
          <div className="grid grid-cols-3 gap-3">
            <select value={form.inspectionType} onChange={(e) => setForm({ ...form, inspectionType: e.target.value })} className="rounded-lg border border-slate-300 px-3 py-2">
              <option value="incoming">Incoming</option><option value="in_process">In-Process</option><option value="final">Final</option>
            </select>
            <input required type="number" min="1" placeholder="Sample Size" value={form.sampleSize} onChange={(e) => setForm({ ...form, sampleSize: e.target.value })} className="rounded-lg border border-slate-300 px-3 py-2" />
            <input required type="number" min="0" placeholder="Defects" value={form.defectCount} onChange={(e) => setForm({ ...form, defectCount: e.target.value })} className="rounded-lg border border-slate-300 px-3 py-2" />
          </div>
          <div className="space-y-1.5 rounded-lg bg-slate-50 p-3">
            <div className="font-semibold text-slate-700">Inspection Checklist</div>
            <label className="flex items-center gap-2"><input type="checkbox" checked={form.visualOk} onChange={(e) => setForm({ ...form, visualOk: e.target.checked })} /> Visual surface & packaging check passed</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={form.dimensionOk} onChange={(e) => setForm({ ...form, dimensionOk: e.target.checked })} /> Dimensional tolerance within spec</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={form.certAttached} onChange={(e) => setForm({ ...form, certAttached: e.target.checked })} /> Material certificate / CoA verified</label>
          </div>
          <select value={form.disposition} onChange={(e) => setForm({ ...form, disposition: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2">
            <option value="passed">Passed → Release Batch</option>
            <option value="hold">Hold → Block Production & Dispatch</option>
            <option value="quarantine">Quarantine → Isolate Lot</option>
            <option value="rejected">Rejected → Permanently Blocked</option>
          </select>
          <input placeholder="Inspector notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2" />
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setShowModal(false)} className="rounded-lg border px-3 py-2">Cancel</button>
            <button type="submit" disabled={createInsp.isPending} className="rounded-lg bg-brand-600 px-4 py-2 font-semibold text-white">Save Inspection</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function DispatchModule({ role, toast }: { role: string; toast: (kind: 'success' | 'error' | 'info', text: string) => void }) {
  const qc = useQueryClient();
  const [showModal, setShowModal] = useState(false);
  const [form, setForm] = useState({ customerName: 'Acme Robotics Inc.', destination: 'Chicago, IL', batchId: '', qty: '1', shipImmediately: false });

  const dispatchQuery = useQuery({ queryKey: ['dispatches'], queryFn: () => apiFetch<{ items: DispatchRow[] }>('/dispatches?limit=50') });
  const batchesQuery = useQuery({ queryKey: ['batches'], queryFn: () => apiFetch<Batch[]>('/batches') });

  const createDispatch = useMutation({
    mutationFn: (body: Record<string, unknown>) => apiFetch('/dispatches', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['dispatches'] });
      qc.invalidateQueries({ queryKey: ['stock-balances'] });
      qc.invalidateQueries({ queryKey: ['summary'] });
      setShowModal(false);
      toast('success', 'Dispatch order created.');
    },
    onError: (e: Error) => toast('error', e.message),
  });

  const updateStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) =>
      apiFetch(`/dispatches/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }),
    onSuccess: (_d, v) => {
      qc.invalidateQueries({ queryKey: ['dispatches'] });
      qc.invalidateQueries({ queryKey: ['stock-balances'] });
      qc.invalidateQueries({ queryKey: ['summary'] });
      toast('success', `Dispatch updated to '${v.status}'.`);
    },
    onError: (e: Error) => toast('error', e.message),
  });

  const canDispatch = ['warehouse_operator', 'finance_officer'].includes(role);

  function submit(e: FormEvent) {
    e.preventDefault();
    const b = batchesQuery.data?.find((x) => x.id === form.batchId);
    createDispatch.mutate({
      customerName: form.customerName,
      destination: form.destination,
      warehouseId: b?.warehouse_id,
      shipImmediately: form.shipImmediately,
      carrierCode: 'MOCK_CARRIER',
      lines: [{ batchId: form.batchId, qty: Number(form.qty) }],
    });
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Finished Goods Dispatch & Shipping</h2>
          <p className="text-xs text-slate-500">Strict server-side QC gate blocks shipping held, pending, or rejected lots. Carrier labels use sandbox mock.</p>
        </div>
        {canDispatch && (
          <button
            type="button"
            onClick={() => { setForm((f) => ({ ...f, batchId: batchesQuery.data?.[0]?.id || '' })); setShowModal(true); }}
            className="rounded-lg bg-brand-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-700"
          >
            + Create Dispatch Order
          </button>
        )}
      </div>

      {dispatchQuery.isLoading ? <SkeletonTable rows={3} cols={6} /> : dispatchQuery.data && dispatchQuery.data.items.length === 0 ? (
        <EmptyState title="No dispatch orders yet" description="Create a dispatch order for any QC-released batch." />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase text-slate-500">
              <tr><th className="px-4 py-3">Dispatch #</th><th className="px-4 py-3">Customer</th><th className="px-4 py-3">Destination</th><th className="px-4 py-3">Tracking (Sandbox)</th><th className="px-4 py-3">Status</th><th className="px-4 py-3 text-right">Action</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {dispatchQuery.data?.items.map((d) => (
                <tr key={d.id}>
                  <td className="px-4 py-3 font-mono text-xs">{d.dispatch_number}</td>
                  <td className="px-4 py-3">{d.customer_name}</td>
                  <td className="px-4 py-3 text-xs">{d.destination}</td>
                  <td className="px-4 py-3 font-mono text-xs">{d.tracking_number || '—'}</td>
                  <td className="px-4 py-3"><StatusBadge status={d.status} /></td>
                  <td className="px-4 py-3 text-right">
                    {canDispatch && d.status === 'ready' && (
                      <button type="button" onClick={() => updateStatus.mutate({ id: d.id, status: 'shipped' })} className="rounded bg-blue-600 px-2.5 py-1 text-[11px] font-semibold text-white">Ship Now</button>
                    )}
                    {canDispatch && d.status === 'shipped' && (
                      <button type="button" onClick={() => updateStatus.mutate({ id: d.id, status: 'delivered' })} className="rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white">Mark Delivered</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={showModal} title="Create Dispatch Order" onClose={() => setShowModal(false)}>
        <form onSubmit={submit} className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <input required placeholder="Customer Name" value={form.customerName} onChange={(e) => setForm({ ...form, customerName: e.target.value })} className="rounded-lg border border-slate-300 px-3 py-2" />
            <input required placeholder="Destination" value={form.destination} onChange={(e) => setForm({ ...form, destination: e.target.value })} className="rounded-lg border border-slate-300 px-3 py-2" />
          </div>
          <select required value={form.batchId} onChange={(e) => setForm({ ...form, batchId: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2">
            <option value="">Select Batch (QC gate enforced server-side)</option>
            {batchesQuery.data?.map((b) => <option key={b.id} value={b.id}>{b.batch_code} · {b.sku} · {b.quality_status} (avail {b.available_qty})</option>)}
          </select>
          <input required type="number" step="0.01" min="0.01" placeholder="Quantity" value={form.qty} onChange={(e) => setForm({ ...form, qty: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2" />
          <label className="flex items-center gap-2"><input type="checkbox" checked={form.shipImmediately} onChange={(e) => setForm({ ...form, shipImmediately: e.target.checked })} /> Ship immediately & generate mock carrier tracking</label>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setShowModal(false)} className="rounded-lg border px-3 py-2">Cancel</button>
            <button type="submit" disabled={createDispatch.isPending} className="rounded-lg bg-brand-600 px-4 py-2 font-semibold text-white">Create Dispatch</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
