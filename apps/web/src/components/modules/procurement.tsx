'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api-client';
import { ConfirmDialog, EmptyState, ErrorBanner, Modal, SkeletonTable, StatusBadge } from '@/components/ui';

interface Supplier {
  id: string;
  code: string;
  name: string;
  contact_email: string;
  contact_phone: string;
  country: string;
  payment_terms: string;
  lead_time_days: number;
  status: string;
  rating: number;
}

interface PurchaseOrder {
  id: string;
  po_number: string;
  supplier_name: string;
  supplier_code: string;
  status: string;
  total_amount: number;
  expected_date: string;
  notes: string;
}

interface Item { id: string; sku: string; name: string; base_uom: string; unit_cost: number; }
interface Warehouse { id: string; code: string; name: string; }

export function ProcurementModule({
  role,
  supplierOnly = false,
  toast,
}: {
  role: string;
  supplierOnly?: boolean;
  toast: (kind: 'success' | 'error' | 'info', text: string) => void;
}) {
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [sortBy, setSortBy] = useState('created_at');
  const [page, setPage] = useState(1);

  const [showSupplierModal, setShowSupplierModal] = useState(false);
  const [supForm, setSupForm] = useState({ code: '', name: '', contactEmail: '', country: 'US', paymentTerms: 'NET30', leadTimeDays: '7' });

  const [showPoModal, setShowPoModal] = useState(false);
  const [poForm, setPoForm] = useState({ supplierId: '', warehouseId: '', expectedDate: '2026-12-31', itemId: '', orderedQty: '100', uom: 'kg', unitPrice: '4.5', notes: '' });

  const [confirmAction, setConfirmAction] = useState<{ title: string; description: string; confirmLabel?: string; destructive?: boolean; run: () => void } | null>(null);
  const [historySupplierId, setHistorySupplierId] = useState<string | null>(null);

  const suppliersQuery = useQuery({
    queryKey: ['suppliers', search],
    queryFn: () => apiFetch<{ items: Supplier[] }>(`/suppliers?limit=50${search ? `&search=${encodeURIComponent(search)}` : ''}`),
  });

  const posQuery = useQuery({
    queryKey: ['purchase-orders', search, statusFilter, sortBy, page],
    queryFn: () =>
      apiFetch<{ items: PurchaseOrder[]; pagination: { total: number; page: number; limit: number } }>(
        `/purchase-orders?page=${page}&limit=10&sortBy=${sortBy}&sortDir=desc${search ? `&search=${encodeURIComponent(search)}` : ''}${statusFilter ? `&status=${statusFilter}` : ''}`
      ),
  });

  const itemsQuery = useQuery({
    queryKey: ['items'],
    queryFn: () => apiFetch<{ items: Item[] }>('/items?limit=100'),
    enabled: !supplierOnly,
  });

  const warehousesQuery = useQuery({
    queryKey: ['warehouses'],
    queryFn: () => apiFetch<Warehouse[]>('/warehouses'),
    enabled: !supplierOnly,
  });

  const historyQuery = useQuery({
    queryKey: ['supplier-history', historySupplierId],
    queryFn: () => apiFetch<{ supplier: Supplier; totalSpendUsd: number; purchaseOrderCount: number; orders: PurchaseOrder[] }>(`/suppliers/${historySupplierId}/history`),
    enabled: Boolean(historySupplierId),
  });

  const createSupplier = useMutation({
    mutationFn: (body: Record<string, unknown>) => apiFetch('/suppliers', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['suppliers'] });
      qc.invalidateQueries({ queryKey: ['summary'] });
      setShowSupplierModal(false);
      setSupForm({ code: '', name: '', contactEmail: '', country: 'US', paymentTerms: 'NET30', leadTimeDays: '7' });
      toast('success', 'Supplier registered successfully.');
    },
    onError: (e: Error) => toast('error', e.message),
  });

  const createPo = useMutation({
    mutationFn: (body: Record<string, unknown>) => apiFetch('/purchase-orders', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['purchase-orders'] });
      qc.invalidateQueries({ queryKey: ['summary'] });
      setShowPoModal(false);
      toast('success', 'Purchase order created and submitted for approval.');
    },
    onError: (e: Error) => toast('error', e.message),
  });

  const poAction = useMutation({
    mutationFn: ({ id, action, body }: { id: string; action: 'approve' | 'reject' | 'acknowledge'; body?: Record<string, unknown> }) =>
      apiFetch(`/purchase-orders/${id}/${action}`, { method: 'POST', body: JSON.stringify(body || {}) }),
    onSuccess: (_d, vars) => {
      qc.invalidateQueries({ queryKey: ['purchase-orders'] });
      qc.invalidateQueries({ queryKey: ['summary'] });
      toast('success', `Purchase order ${vars.action}d.`);
    },
    onError: (e: Error) => toast('error', e.message),
  });

  const canCreatePo = ['procurement_officer', 'production_planner', 'finance_officer'].includes(role);
  const canCreateSupplier = ['procurement_officer', 'finance_officer'].includes(role);
  const canApprove = ['procurement_officer', 'production_planner', 'finance_officer'].includes(role);

  function handleSupplierSubmit(e: FormEvent) {
    e.preventDefault();
    createSupplier.mutate({ ...supForm, leadTimeDays: Number(supForm.leadTimeDays) });
  }

  function handlePoSubmit(e: FormEvent) {
    e.preventDefault();
    createPo.mutate({
      supplierId: poForm.supplierId,
      warehouseId: poForm.warehouseId,
      expectedDate: poForm.expectedDate,
      notes: poForm.notes,
      lines: [{ itemId: poForm.itemId, orderedQty: Number(poForm.orderedQty), uom: poForm.uom, unitPrice: Number(poForm.unitPrice) }],
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            {supplierOnly ? 'Supplier Portal (Restricted Scope)' : 'Procurement & Supplier Management'}
          </h2>
          <p className="text-xs text-slate-500">Create, approve, reject, and track purchase orders and supplier history.</p>
        </div>
        {!supplierOnly && (
          <div className="flex flex-wrap gap-2">
            {canCreateSupplier && (
              <button type="button" onClick={() => setShowSupplierModal(true)} className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                + Register Supplier
              </button>
            )}
            {canCreatePo && (
              <button
                type="button"
                onClick={() => {
                  const firstSup = suppliersQuery.data?.items[0]?.id || '';
                  const firstWh = warehousesQuery.data?.[0]?.id || '';
                  const firstItem = itemsQuery.data?.items[0];
                  setPoForm((f) => ({
                    ...f,
                    supplierId: f.supplierId || firstSup,
                    warehouseId: f.warehouseId || firstWh,
                    itemId: f.itemId || firstItem?.id || '',
                    uom: firstItem?.base_uom || 'kg',
                    unitPrice: String(firstItem?.unit_cost ?? 4.5),
                  }));
                  setShowPoModal(true);
                }}
                className="rounded-lg bg-brand-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-700"
              >
                + New Purchase Order
              </button>
            )}
          </div>
        )}
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-3 rounded-xl border border-slate-200 bg-white p-3">
        <input
          type="search"
          placeholder="Search PO # or supplier…"
          value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(1); }}
          className="min-w-[200px] flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs focus:border-brand-600 focus:outline-none"
        />
        <select value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }} aria-label="Filter PO status" className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs">
          <option value="">All Statuses</option>
          <option value="pending_approval">Pending Approval</option>
          <option value="approved">Approved</option>
          <option value="acknowledged">Acknowledged</option>
          <option value="partially_received">Partially Received</option>
          <option value="received">Received</option>
          <option value="cancelled">Cancelled / Rejected</option>
        </select>
        <select value={sortBy} onChange={(e) => setSortBy(e.target.value)} aria-label="Sort POs" className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs">
          <option value="created_at">Sort: Newest</option>
          <option value="amount">Sort: Amount</option>
          <option value="expected_date">Sort: Expected Date</option>
          <option value="status">Sort: Status</option>
        </select>
      </div>

      {/* PO Table */}
      {posQuery.isLoading ? (
        <SkeletonTable rows={4} cols={6} />
      ) : posQuery.isError ? (
        <ErrorBanner message={(posQuery.error as Error).message} />
      ) : posQuery.data && posQuery.data.items.length === 0 ? (
        <EmptyState title="No purchase orders found" description="Adjust filters or create a new purchase order." />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">PO #</th>
                <th className="px-4 py-3">Supplier</th>
                <th className="px-4 py-3">Expected</th>
                <th className="px-4 py-3">Amount</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {posQuery.data?.items.map((po) => (
                <tr key={po.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3 font-mono text-xs font-semibold text-slate-900">{po.po_number}</td>
                  <td className="px-4 py-3">{po.supplier_name}</td>
                  <td className="px-4 py-3 text-xs text-slate-600">{po.expected_date}</td>
                  <td className="px-4 py-3 font-medium tabular-nums">${Number(po.total_amount).toLocaleString()}</td>
                  <td className="px-4 py-3"><StatusBadge status={po.status} /></td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex gap-1.5">
                      {canApprove && ['draft', 'pending_approval'].includes(po.status) && (
                        <>
                          <button
                            type="button"
                            onClick={() => setConfirmAction({
                              title: `Approve ${po.po_number}?`,
                              description: `Approving commits $${Number(po.total_amount).toLocaleString()} (enforced against your role approval limit).`,
                              confirmLabel: 'Approve PO',
                              run: () => poAction.mutate({ id: po.id, action: 'approve' }),
                            })}
                            className="rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmAction({
                              title: `Reject ${po.po_number}?`,
                              description: 'This cancels the purchase order and logs the rejection in the audit trail.',
                              confirmLabel: 'Reject PO',
                              destructive: true,
                              run: () => poAction.mutate({ id: po.id, action: 'reject', body: { reason: 'Rejected via ERP console' } }),
                            })}
                            className="rounded bg-red-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-red-700"
                          >
                            Reject
                          </button>
                        </>
                      )}
                      {po.status === 'approved' && (role === 'supplier' || role === 'procurement_officer') && (
                        <button
                          type="button"
                          onClick={() => poAction.mutate({ id: po.id, action: 'acknowledge' })}
                          className="rounded bg-blue-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-blue-700"
                        >
                          Acknowledge
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {posQuery.data && posQuery.data.pagination.total > 10 && (
            <div className="flex items-center justify-between border-t border-slate-200 px-4 py-2 text-xs text-slate-600">
              <span>Total: {posQuery.data.pagination.total}</span>
              <div className="flex gap-2">
                <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="rounded border px-2 py-1 disabled:opacity-40">Prev</button>
                <span className="py-1">Page {page}</span>
                <button type="button" disabled={page * 10 >= posQuery.data.pagination.total} onClick={() => setPage((p) => p + 1)} className="rounded border px-2 py-1 disabled:opacity-40">Next</button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Suppliers Directory */}
      {!supplierOnly && (
        <section className="space-y-3">
          <h3 className="text-sm font-semibold text-slate-900">Suppliers Directory</h3>
          {suppliersQuery.isLoading ? (
            <SkeletonTable rows={2} cols={5} />
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
              <table className="min-w-full divide-y divide-slate-200 text-sm">
                <thead className="bg-slate-50 text-left text-xs font-semibold uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5">Code</th>
                    <th className="px-4 py-2.5">Name</th>
                    <th className="px-4 py-2.5">Contact</th>
                    <th className="px-4 py-2.5">Lead Time</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5 text-right">History</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {suppliersQuery.data?.items.map((s) => (
                    <tr key={s.id}>
                      <td className="px-4 py-2.5 font-mono text-xs">{s.code}</td>
                      <td className="px-4 py-2.5 font-medium">{s.name}</td>
                      <td className="px-4 py-2.5 text-xs text-slate-600">{s.contact_email}</td>
                      <td className="px-4 py-2.5 text-xs">{s.lead_time_days}d · {s.payment_terms}</td>
                      <td className="px-4 py-2.5"><StatusBadge status={s.status} /></td>
                      <td className="px-4 py-2.5 text-right">
                        <button type="button" onClick={() => setHistorySupplierId(s.id)} className="text-xs font-semibold text-brand-700 hover:underline">
                          View History
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Modals */}
      <Modal open={showSupplierModal} title="Register New Supplier" onClose={() => setShowSupplierModal(false)}>
        <form onSubmit={handleSupplierSubmit} className="space-y-3 text-sm">
          <div className="grid grid-cols-2 gap-3">
            <input required placeholder="Code (e.g. SUP-TITAN)" value={supForm.code} onChange={(e) => setSupForm({ ...supForm, code: e.target.value })} className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
            <input required placeholder="Company Name" value={supForm.name} onChange={(e) => setSupForm({ ...supForm, name: e.target.value })} className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          </div>
          <input required type="email" placeholder="Contact Email" value={supForm.contactEmail} onChange={(e) => setSupForm({ ...supForm, contactEmail: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          <div className="grid grid-cols-3 gap-3">
            <input placeholder="Country" value={supForm.country} onChange={(e) => setSupForm({ ...supForm, country: e.target.value })} className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
            <input placeholder="Terms" value={supForm.paymentTerms} onChange={(e) => setSupForm({ ...supForm, paymentTerms: e.target.value })} className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
            <input type="number" min="0" placeholder="Lead Days" value={supForm.leadTimeDays} onChange={(e) => setSupForm({ ...supForm, leadTimeDays: e.target.value })} className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setShowSupplierModal(false)} className="rounded-lg border px-3 py-2 text-xs">Cancel</button>
            <button type="submit" disabled={createSupplier.isPending} className="rounded-lg bg-brand-600 px-4 py-2 text-xs font-semibold text-white">{createSupplier.isPending ? 'Saving…' : 'Create Supplier'}</button>
          </div>
        </form>
      </Modal>

      <Modal open={showPoModal} title="Create Purchase Order" onClose={() => setShowPoModal(false)}>
        <form onSubmit={handlePoSubmit} className="space-y-3 text-sm">
          <div className="grid grid-cols-2 gap-3">
            <select required value={poForm.supplierId} onChange={(e) => setPoForm({ ...poForm, supplierId: e.target.value })} className="rounded-lg border border-slate-300 px-3 py-2 text-xs">
              <option value="">Select Supplier</option>
              {suppliersQuery.data?.items.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <select required value={poForm.warehouseId} onChange={(e) => setPoForm({ ...poForm, warehouseId: e.target.value })} className="rounded-lg border border-slate-300 px-3 py-2 text-xs">
              <option value="">Target Warehouse</option>
              {warehousesQuery.data?.map((w) => <option key={w.id} value={w.id}>{w.code} — {w.name}</option>)}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <select required value={poForm.itemId} onChange={(e) => setPoForm({ ...poForm, itemId: e.target.value })} className="rounded-lg border border-slate-300 px-3 py-2 text-xs">
              <option value="">Select Item</option>
              {itemsQuery.data?.items.map((i) => <option key={i.id} value={i.id}>{i.sku} — {i.name}</option>)}
            </select>
            <input required type="date" value={poForm.expectedDate} onChange={(e) => setPoForm({ ...poForm, expectedDate: e.target.value })} className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <input required type="number" step="0.01" min="0.01" placeholder="Qty" value={poForm.orderedQty} onChange={(e) => setPoForm({ ...poForm, orderedQty: e.target.value })} className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
            <select value={poForm.uom} onChange={(e) => setPoForm({ ...poForm, uom: e.target.value })} className="rounded-lg border border-slate-300 px-3 py-2 text-xs">
              {['kg', 'g', 'L', 'mL', 'ea', 'box', 'm'].map((u) => <option key={u} value={u}>{u}</option>)}
            </select>
            <input required type="number" step="0.01" min="0" placeholder="Unit Price $" value={poForm.unitPrice} onChange={(e) => setPoForm({ ...poForm, unitPrice: e.target.value })} className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          </div>
          <input placeholder="Notes (optional)" value={poForm.notes} onChange={(e) => setPoForm({ ...poForm, notes: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setShowPoModal(false)} className="rounded-lg border px-3 py-2 text-xs">Cancel</button>
            <button type="submit" disabled={createPo.isPending} className="rounded-lg bg-brand-600 px-4 py-2 text-xs font-semibold text-white">{createPo.isPending ? 'Creating…' : 'Create PO'}</button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(historySupplierId)} title="Supplier Purchase History" onClose={() => setHistorySupplierId(null)}>
        {historyQuery.isLoading ? (
          <p className="text-xs text-slate-500">Loading history…</p>
        ) : historyQuery.data ? (
          <div className="space-y-3 text-xs">
            <div className="rounded-lg bg-slate-50 p-3">
              <div className="font-semibold text-slate-900">{historyQuery.data.supplier.name}</div>
              <div className="text-slate-600">Total Spend: <strong>${historyQuery.data.totalSpendUsd.toLocaleString()}</strong> · Orders: {historyQuery.data.purchaseOrderCount}</div>
            </div>
            {historyQuery.data.orders.map((o) => (
              <div key={o.id} className="flex items-center justify-between border-b border-slate-100 py-2">
                <span className="font-mono">{o.po_number}</span>
                <span>${Number(o.total_amount).toLocaleString()}</span>
                <StatusBadge status={o.status} />
              </div>
            ))}
          </div>
        ) : null}
      </Modal>

      <ConfirmDialog
        open={Boolean(confirmAction)}
        title={confirmAction?.title || ''}
        description={confirmAction?.description || ''}
        confirmLabel={confirmAction?.confirmLabel || 'Confirm'}
        destructive={confirmAction?.destructive}
        onCancel={() => setConfirmAction(null)}
        onConfirm={() => { confirmAction?.run(); setConfirmAction(null); }}
      />
    </div>
  );
}
