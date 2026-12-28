'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api-client';
import { barcodeSchema } from '@/lib/schemas';
import { ErrorBanner, StatusBadge } from '@/components/ui';

interface JobRow { id: string; job_type: string; status: string; attempts: number; max_attempts: number; last_error: string | null; created_at: string; }
interface WebhookRow { id: string; provider: string; event_id: string; event_type: string; signature_valid: number; status: string; received_at: string; }
interface AuditRow { id: number; request_id: string; actor_role: string; action: string; entity_type: string; entity_id: string; created_at: string; }

export function IntegrationsModule({ role, toast }: { role: string; toast: (kind: 'success' | 'error' | 'info', text: string) => void }) {
  const qc = useQueryClient();
  const [barcode, setBarcode] = useState('SS|SKU:RM-STL-001|LOT:LOT-STL-2026-001|QTY:10|UOM:kg');
  const [barcodeRes, setBarcodeRes] = useState<Record<string, unknown> | null>(null);
  const [barcodeErr, setBarcodeErr] = useState<string | null>(null);
  const [csvText, setCsvText] = useState('sku,name,category,base_uom,unit_cost\nRM-GASKET-01,Rubber Seal Gasket,raw_material,ea,1.75\nBAD SKU,Invalid Row,bad_cat,zz,-1');
  const [csvRes, setCsvRes] = useState<Record<string, unknown> | null>(null);
  const [labelRes, setLabelRes] = useState<Record<string, unknown> | null>(null);

  const jobsQuery = useQuery({ queryKey: ['jobs'], queryFn: () => apiFetch<JobRow[]>('/jobs'), enabled: ['finance_officer', 'production_planner'].includes(role) });
  const webhooksQuery = useQuery({ queryKey: ['webhooks'], queryFn: () => apiFetch<WebhookRow[]>('/integrations/webhooks'), enabled: ['finance_officer', 'procurement_officer'].includes(role) });

  const replayJob = useMutation({
    mutationFn: (id: string) => apiFetch(`/jobs/${id}/replay`, { method: 'POST' }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['jobs'] }); toast('success', 'Job re-queued from dead-letter queue.'); },
    onError: (e: Error) => toast('error', e.message),
  });

  const enqueueTestJob = useMutation({
    mutationFn: () => apiFetch('/jobs', { method: 'POST', body: JSON.stringify({ jobType: 'mrp_recompute', payload: { horizonDays: 30 } }) }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['jobs'] }); toast('success', 'Background job enqueued.'); },
    onError: (e: Error) => toast('error', e.message),
  });

  async function scan(e: FormEvent) {
    e.preventDefault();
    setBarcodeErr(null);
    const p = barcodeSchema.safeParse({ code: barcode });
    if (!p.success) { setBarcodeErr(p.error.issues[0]?.message || 'Invalid barcode'); return; }
    try {
      const r = await apiFetch<Record<string, unknown>>('/integrations/barcode/scan', { method: 'POST', body: JSON.stringify(p.data) });
      setBarcodeRes(r);
    } catch (err) {
      setBarcodeErr(err instanceof Error ? err.message : 'Scan failed');
    }
  }

  async function importCsv() {
    try {
      const r = await apiFetch<Record<string, unknown>>('/integrations/edi/items/import', { method: 'POST', body: JSON.stringify({ csv: csvText }) });
      setCsvRes(r);
      qc.invalidateQueries({ queryKey: ['items'] });
      toast('info', `CSV processed: ${(r as { importedCount?: number }).importedCount} imported, ${(r as { errorCount?: number }).errorCount} errors.`);
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Import failed');
    }
  }

  async function testCarrier() {
    try {
      const r = await apiFetch<Record<string, unknown>>('/integrations/shipping/labels', { method: 'POST', body: JSON.stringify({ carrierCode: 'MOCK_CARRIER', weightKg: 12 }) });
      setLabelRes(r);
      toast('success', 'Sandbox carrier label booked (mocked integration).');
    } catch (err) {
      toast('error', err instanceof Error ? err.message : 'Carrier error');
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-slate-900">Integrations, EDI, Barcode & Background Jobs</h2>
        <p className="text-xs text-slate-500">Supplier webhook HMAC logs, shipping carrier <strong>(sandbox mock)</strong>, barcode scanner, CSV/EDI validator & DLQ worker.</p>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <h3 className="text-sm font-semibold text-slate-900">Barcode / QR Scanner</h3>
          <form onSubmit={scan} className="mt-3 flex gap-2">
            <input value={barcode} onChange={(e) => setBarcode(e.target.value)} className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 font-mono text-xs" />
            <button type="submit" className="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white">Scan</button>
          </form>
          {barcodeErr && <div className="mt-2"><ErrorBanner message={barcodeErr} /></div>}
          {barcodeRes && <pre className="mt-3 max-h-48 overflow-auto rounded-lg bg-slate-900 p-3 text-[11px] text-slate-100">{JSON.stringify(barcodeRes, null, 2)}</pre>}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">Shipping Provider <span className="ml-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">SANDBOX MOCK</span></h3>
            <button type="button" onClick={testCarrier} className="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white">Book Label</button>
          </div>
          {labelRes ? (
            <pre className="mt-3 overflow-auto rounded-lg bg-slate-900 p-3 text-[11px] text-slate-100">{JSON.stringify(labelRes, null, 2)}</pre>
          ) : (
            <p className="mt-2 text-xs text-slate-500">Simulates carrier booking with timeout, exponential backoff retry & circuit breaker.</p>
          )}
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">CSV / EDI Item Import (Row-Level Validation)</h3>
          <button type="button" onClick={importCsv} className="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white">Validate & Import</button>
        </div>
        <textarea rows={4} value={csvText} onChange={(e) => setCsvText(e.target.value)} className="mt-2 w-full rounded-lg border border-slate-300 p-2.5 font-mono text-xs" />
        {csvRes && <pre className="mt-3 max-h-48 overflow-auto rounded-lg bg-slate-900 p-3 text-[11px] text-slate-100">{JSON.stringify(csvRes, null, 2)}</pre>}
      </div>

      {['finance_officer', 'production_planner'].includes(role) && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">Background Jobs & Dead-Letter Queue</h3>
            <button type="button" onClick={() => enqueueTestJob.mutate()} className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">+ Enqueue MRP Job</button>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50 text-left font-semibold uppercase text-slate-500">
                <tr><th className="px-3 py-2">Type</th><th className="px-3 py-2">Attempts</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Error</th><th className="px-3 py-2 text-right">Action</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {jobsQuery.data?.map((j) => (
                  <tr key={j.id}>
                    <td className="px-3 py-2 font-mono">{j.job_type}</td>
                    <td className="px-3 py-2">{j.attempts}/{j.max_attempts}</td>
                    <td className="px-3 py-2"><StatusBadge status={j.status} /></td>
                    <td className="px-3 py-2 text-slate-500">{j.last_error || '—'}</td>
                    <td className="px-3 py-2 text-right">
                      {['dead_letter', 'failed'].includes(j.status) && (
                        <button type="button" onClick={() => replayJob.mutate(j.id)} className="rounded bg-brand-600 px-2 py-1 text-[11px] font-semibold text-white">Replay</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {['finance_officer', 'procurement_officer'].includes(role) && webhooksQuery.data && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <h3 className="mb-2 text-sm font-semibold text-slate-900">Supplier Webhook Events (HMAC-SHA256 Verified)</h3>
          <div className="overflow-x-auto text-xs">
            {webhooksQuery.data.length === 0 ? <p className="text-slate-500">No webhook events received yet.</p> : (
              <table className="min-w-full divide-y divide-slate-200">
                <thead className="bg-slate-50 text-left font-semibold uppercase text-slate-500">
                  <tr><th className="px-3 py-2">Event ID</th><th className="px-3 py-2">Type</th><th className="px-3 py-2">HMAC</th><th className="px-3 py-2">Status</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {webhooksQuery.data.map((w) => (
                    <tr key={w.id}><td className="px-3 py-2 font-mono">{w.event_id}</td><td className="px-3 py-2">{w.event_type}</td><td className="px-3 py-2">{w.signature_valid ? 'Valid' : 'Invalid'}</td><td className="px-3 py-2"><StatusBadge status={w.status} /></td></tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function AuditModule() {
  const auditQuery = useQuery({ queryKey: ['audit-logs'], queryFn: () => apiFetch<AuditRow[]>('/audit-logs?limit=100') });
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold text-slate-900">Security & Compliance Audit Trail</h2>
        <p className="text-xs text-slate-500">Immutable record of logins, approvals, rejections, stock adjustments, quality decisions, and webhooks.</p>
      </div>
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
        <table className="min-w-full divide-y divide-slate-200 text-xs">
          <thead className="bg-slate-50 text-left font-semibold uppercase text-slate-500">
            <tr><th className="px-4 py-2.5">ID</th><th className="px-4 py-2.5">Action</th><th className="px-4 py-2.5">Actor Role</th><th className="px-4 py-2.5">Entity</th><th className="px-4 py-2.5">Request ID</th><th className="px-4 py-2.5">Timestamp</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {auditQuery.data?.map((a) => (
              <tr key={a.id}>
                <td className="px-4 py-2 font-mono text-slate-500">#{a.id}</td>
                <td className="px-4 py-2 font-mono font-semibold text-slate-900">{a.action}</td>
                <td className="px-4 py-2">{a.actor_role}</td>
                <td className="px-4 py-2">{a.entity_type}:{a.entity_id.slice(0, 8)}</td>
                <td className="px-4 py-2 font-mono text-slate-500">{a.request_id.slice(0, 8)}</td>
                <td className="px-4 py-2 text-slate-500">{new Date(a.created_at).toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
