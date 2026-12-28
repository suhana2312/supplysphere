#!/usr/bin/env node
/**
 * Executable Incident Simulation Suite (Assessment 15)
 * Reproduces, detects, resolves, and verifies all 6 required manufacturing incidents:
 *  1. Stock mismatch (balance vs ledger drift)
 *  2. Failed work order (insufficient released stock)
 *  3. Incorrect / circular BOM
 *  4. Supplier delay webhook
 *  5. Duplicate goods receipt (retry storm)
 *  6. Production queue backlog & dead-letter recovery
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initDatabase } from '../services/api/src/db/index.mjs';
import { SEED_IDS } from '../services/api/src/db/seed.mjs';
import { buildApiApp } from '../services/api/src/app.mjs';
import { computeHmacSignature } from '../services/api/src/utils/crypto.mjs';
import { config } from '../services/api/src/config/index.mjs';
import { processDueJobs } from '../services/worker/src/worker.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pw = process.env.SEED_DEMO_PASSWORD || 'Supply@2026!';

const db = await initDatabase({ driver: 'sqlite', sqlitePath: ':memory:', seed: true });
const app = buildApiApp(db);
const server = app.createServer();
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const baseUrl = `http://127.0.0.1:${server.address().port}`;

async function req(method, urlPath, { token, body, headers = {} } = {}) {
  const h = { 'Content-Type': 'application/json', ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${urlPath}`, { method, headers: h, body: body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined });
  return { status: res.status, json: await res.json().catch(() => ({})) };
}

const fin = (await req('POST', '/api/v1/auth/login', { body: { email: 'finance@supplysphere.local', password: pw } })).json.data.accessToken;
const planner = (await req('POST', '/api/v1/auth/login', { body: { email: 'planner@supplysphere.local', password: pw } })).json.data.accessToken;
const wh = (await req('POST', '/api/v1/auth/login', { body: { email: 'warehouse@supplysphere.local', password: pw } })).json.data.accessToken;

const results = [];

// 1. Stock Mismatch Simulation (simulate out-of-band DB drift, detect via /reconcile)
db.run('UPDATE stock_balances SET on_hand_qty = on_hand_qty + 7 WHERE id = ?', [SEED_IDS.balSteel1]);
const mismatch = await req('GET', '/api/v1/inventory/reconcile', { token: fin });
db.run('UPDATE stock_balances SET on_hand_qty = on_hand_qty - 7 WHERE id = ?', [SEED_IDS.balSteel1]); // restore
const fixed = await req('GET', '/api/v1/inventory/reconcile', { token: fin });
results.push({ incident: '1_stock_mismatch', detectedDrift: mismatch.json.data.mismatches[0]?.drift, restoredConsistent: fixed.json.data.consistent, passed: mismatch.json.data.consistent === false && fixed.json.data.consistent === true });

// 2. Failed Work Order (insufficient released stock)
const wo = await req('POST', '/api/v1/work-orders', { token: planner, body: { finishedItemId: SEED_IDS.itemGearbox, bomId: SEED_IDS.bomGearboxV1, workCenterId: SEED_IDS.wcCnc, warehouseId: SEED_IDS.whFg, plannedQty: 50, scheduledStart: '2026-06-01T08:00:00Z', scheduledEnd: '2026-06-02T17:00:00Z' } });
const woFail = await req('POST', `/api/v1/work-orders/${wo.json.data.id}/reserve`, { token: planner });
results.push({ incident: '2_failed_work_order', status: woFail.status, message: woFail.json.error?.message, passed: woFail.status === 409 });

// 3. Incorrect / Circular BOM
const badBom = await req('POST', '/api/v1/boms', { token: planner, body: { bomCode: 'BOM-BAD', finishedItemId: SEED_IDS.itemGearbox, effectiveFrom: '2026-06-01', lines: [{ componentItemId: SEED_IDS.itemGearbox, qtyPerOutput: 1, uom: 'ea' }] } });
results.push({ incident: '3_circular_bom', status: badBom.status, message: badBom.json.error?.message, passed: badBom.status === 422 });

// 4. Supplier Delay Webhook
const whBody = JSON.stringify({ eventId: 'inc-delay-1', eventType: 'shipment.delayed', poNumber: 'PO-2026-0001', newExpectedDate: '2026-09-15', reason: 'Port congestion' });
const whRes = await req('POST', '/api/v1/integrations/webhooks/supplier', { body: whBody, headers: { 'X-Webhook-Signature': computeHmacSignature(whBody, config.supplierWebhookSecret), 'X-Webhook-Event-Id': 'inc-delay-1' } });
results.push({ incident: '4_supplier_delay', status: whRes.status, sideEffect: whRes.json.data?.sideEffect, passed: whRes.status === 200 && whRes.json.data?.sideEffect === 'po_expected_date_updated' });

// 5. Duplicate Goods Receipt
const grnBody = { poId: SEED_IDS.poOpen, supplierDeliveryRef: 'INC-DUP-1', lines: [{ poLineId: SEED_IDS.poLineSteel, binId: SEED_IDS.binRawA1, receivedQty: 10, uom: 'kg', batchCode: 'LOT-INC-DUP', autoRelease: true }] };
const g1 = await req('POST', '/api/v1/goods-receipts', { token: wh, body: grnBody, headers: { 'Idempotency-Key': 'inc-grn-key' } });
const g2 = await req('POST', '/api/v1/goods-receipts', { token: wh, body: grnBody, headers: { 'Idempotency-Key': 'inc-grn-key' } });
results.push({ incident: '5_duplicate_receipt', firstStatus: g1.status, replayStatus: g2.status, replayFlag: g2.json.meta?.idempotentReplay, passed: g1.status === 201 && g2.status === 200 && g2.json.meta?.idempotentReplay === true });

// 6. Production Queue Backlog & DLQ Recovery
const enq = await req('POST', '/api/v1/jobs', { token: fin, body: { jobType: 'simulate_failure', maxAttempts: 1 } });
await processDueJobs(db);
const dlq = await req('GET', '/api/v1/jobs?status=dead_letter', { token: fin });
const replay = await req('POST', `/api/v1/jobs/${enq.json.data.id}/replay`, { token: fin });
results.push({ incident: '6_queue_backlog_dlq', deadLetterCount: dlq.json.data.length, replayedStatus: replay.json.data?.status, passed: dlq.json.data.length === 1 && replay.json.data?.status === 'pending' });

const report = {
  executedAt: new Date().toISOString(),
  allPassed: results.every((r) => r.passed),
  scenarios: results,
};

const outPath = path.join(root, 'docs', 'evidence', 'incident-simulation-report.json');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));

await new Promise((r) => server.close(r));
await db.close();

if (!report.allPassed) process.exit(1);
