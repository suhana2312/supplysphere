import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { initDatabase } from '../../services/api/src/db/index.mjs';
import { SEED_IDS } from '../../services/api/src/db/seed.mjs';
import { buildApiApp } from '../../services/api/src/app.mjs';
import { computeHmacSignature } from '../../services/api/src/utils/crypto.mjs';
import { config } from '../../services/api/src/config/index.mjs';
import { processDueJobs } from '../../services/worker/src/worker.mjs';

const DEMO_PW = process.env.SEED_DEMO_PASSWORD || 'Supply@2026!';

async function createTestServer() {
  const db = await initDatabase({ driver: 'sqlite', sqlitePath: ':memory:', seed: true });
  const app = buildApiApp(db);
  const server = app.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  async function req(method, path, { token, body, headers = {} } = {}) {
    const h = { 'Content-Type': 'application/json', ...headers };
    if (token) h.Authorization = `Bearer ${token}`;
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: h,
      body: body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* CSV or metrics */ }
    return { status: res.status, headers: res.headers, json, text };
  }

  async function login(email) {
    const r = await req('POST', '/api/v1/auth/login', { body: { email, password: DEMO_PW } });
    assert.equal(r.status, 200, `Login failed for ${email}: ${r.text}`);
    return r.json.data;
  }

  return {
    db, server, req, login,
    close: async () => {
      await new Promise((resolve) => server.close(resolve));
      await db.close();
    },
  };
}

describe('SupplySphere Core API, Auth, Concurrency, Workflow & Integrations', () => {
  let ctx;

  beforeEach(async () => { ctx = await createTestServer(); });
  afterEach(async () => { await ctx.close(); });

  it('serves health, readiness, security headers, and Prometheus metrics', async () => {
    const h = await ctx.req('GET', '/health');
    assert.equal(h.status, 200);
    assert.equal(h.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(h.headers.get('x-frame-options'), 'DENY');
    assert.ok(h.headers.get('x-request-id'));

    const ready = await ctx.req('GET', '/ready');
    assert.equal(ready.status, 200);
    assert.equal(ready.json.data.status, 'ready');

    const m = await ctx.req('GET', '/metrics');
    assert.equal(m.status, 200);
    assert.match(m.text, /supplysphere_http_requests_total/);
  });

  it('enforces JWT login, refresh rotation, and refresh-token reuse revocation', async () => {
    const bad = await ctx.req('POST', '/api/v1/auth/login', { body: { email: 'finance@supplysphere.local', password: 'WrongPassword!' } });
    assert.equal(bad.status, 401);

    const session = await ctx.login('finance@supplysphere.local');
    const rotated = await ctx.req('POST', '/api/v1/auth/refresh', { body: { refreshToken: session.refreshToken } });
    assert.equal(rotated.status, 200);
    assert.notEqual(rotated.json.data.refreshToken, session.refreshToken);

    // Replaying the old rotated refresh token triggers family revocation!
    const replay = await ctx.req('POST', '/api/v1/auth/refresh', { body: { refreshToken: session.refreshToken } });
    assert.equal(replay.status, 401);
    assert.match(replay.json.error.message, /reuse detected/i);

    // Even the newer token in the same compromised family is now revoked
    const afterFamilyRevoke = await ctx.req('POST', '/api/v1/auth/refresh', { body: { refreshToken: rotated.json.data.refreshToken } });
    assert.equal(afterFamilyRevoke.status, 401);
  });

  it('isolates supplier portal to own POs and enforces PO approval limits', async () => {
    const apex = await ctx.login('supplier.apex@supplysphere.local');
    const nova = await ctx.login('supplier.nova@supplysphere.local');
    const proc = await ctx.login('procurement@supplysphere.local');
    const fin = await ctx.login('finance@supplysphere.local');

    // Apex sees PO-2026-0001; Nova sees zero POs and gets 403 on direct access
    const apexPos = await ctx.req('GET', '/api/v1/purchase-orders', { token: apex.accessToken });
    assert.equal(apexPos.json.data.items.length, 1);

    const novaPos = await ctx.req('GET', '/api/v1/purchase-orders', { token: nova.accessToken });
    assert.equal(novaPos.json.data.items.length, 0);

    const crossTenant = await ctx.req('GET', `/api/v1/purchase-orders/${SEED_IDS.poOpen}`, { token: nova.accessToken });
    assert.equal(crossTenant.status, 403);

    // High-value PO ($50,000) exceeds procurement officer limit ($25,000) -> 403, Finance approves -> 200
    const createdPo = await ctx.req('POST', '/api/v1/purchase-orders', {
      token: proc.accessToken,
      body: {
        supplierId: SEED_IDS.supApex,
        warehouseId: SEED_IDS.whRaw,
        expectedDate: '2026-12-31',
        lines: [{ itemId: SEED_IDS.itemSteel, orderedQty: 10000, uom: 'kg', unitPrice: 5.0 }],
      },
    });
    assert.equal(createdPo.status, 201);
    const poId = createdPo.json.data.id;

    const deniedApprove = await ctx.req('POST', `/api/v1/purchase-orders/${poId}/approve`, { token: proc.accessToken });
    assert.equal(deniedApprove.status, 403);

    const allowedApprove = await ctx.req('POST', `/api/v1/purchase-orders/${poId}/approve`, { token: fin.accessToken });
    assert.equal(allowedApprove.status, 200);
    assert.equal(allowedApprove.json.data.status, 'approved');
  });

  it('enforces append-only inventory_ledger immutability at DB level', () => {
    assert.throws(() => {
      ctx.db.run('UPDATE inventory_ledger SET qty_delta = 999 WHERE id = 1');
    }, /append-only/);
    assert.throws(() => {
      ctx.db.run('DELETE FROM inventory_ledger WHERE id = 1');
    }, /append-only/);
  });

  it('converts units accurately and rejects incompatible conversions', async () => {
    const wh = await ctx.login('warehouse@supplysphere.local');
    const ok = await ctx.req('GET', '/api/v1/inventory/convert?qty=500&from=mL&to=L', { token: wh.accessToken });
    assert.equal(ok.status, 200);
    assert.equal(ok.json.data.convertedQty, 0.5);

    const bad = await ctx.req('GET', '/api/v1/inventory/convert?qty=10&from=kg&to=L', { token: wh.accessToken });
    assert.equal(bad.status, 422);
  });

  it('prevents duplicate goods receipts via idempotency keys and blocks excessive over-receipts', async () => {
    const wh = await ctx.login('warehouse@supplysphere.local');
    const payload = {
      poId: SEED_IDS.poOpen,
      supplierDeliveryRef: 'DLV-9001',
      lines: [{ poLineId: SEED_IDS.poLineSteel, binId: SEED_IDS.binRawA1, receivedQty: 50, uom: 'kg', batchCode: 'LOT-STL-IDEM-1', autoRelease: true }],
    };

    const first = await ctx.req('POST', '/api/v1/goods-receipts', { token: wh.accessToken, body: payload, headers: { 'Idempotency-Key': 'idem-grn-001' } });
    assert.equal(first.status, 201);
    assert.equal(first.json.meta.idempotentReplay, false);

    // Retry with exact same Idempotency-Key -> HTTP 200 replay, NO duplicate stock credited!
    const replay = await ctx.req('POST', '/api/v1/goods-receipts', { token: wh.accessToken, body: payload, headers: { 'Idempotency-Key': 'idem-grn-001' } });
    assert.equal(replay.status, 200);
    assert.equal(replay.json.meta.idempotentReplay, true);

    const steelBal = ctx.db.get("SELECT SUM(on_hand_qty) AS total FROM stock_balances WHERE item_id = ?", [SEED_IDS.itemSteel]);
    assert.equal(steelBal.total, 150); // 100 opening + 50 received once (NOT 200)

    // Attempt over-receipt beyond 10% tolerance (ordered 200, already 50, try +200 -> 250 > 220)
    const over = await ctx.req('POST', '/api/v1/goods-receipts', {
      token: wh.accessToken,
      headers: { 'Idempotency-Key': 'idem-grn-over' },
      body: {
        poId: SEED_IDS.poOpen,
        supplierDeliveryRef: 'DLV-OVER',
        lines: [{ poLineId: SEED_IDS.poLineSteel, binId: SEED_IDS.binRawA1, receivedQty: 200, uom: 'kg', batchCode: 'LOT-OVER' }],
      },
    });
    assert.equal(over.status, 409);
  });

  it('CAPSTONE: prevents over-allocation under concurrent stock reservations', async () => {
    const planner = await ctx.login('planner@supplysphere.local');
    // Opening steel stock = 100 kg. Each WO for 6 gearboxes requires 6 * 10 * 1.05 = 63 kg steel.
    // Two concurrent reservations for 63 kg each MUST allow strictly ONE and reject ONE with 409!
    const makeWo = async (num) => {
      const r = await ctx.req('POST', '/api/v1/work-orders', {
        token: planner.accessToken,
        body: {
          woNumber: num,
          finishedItemId: SEED_IDS.itemGearbox,
          bomId: SEED_IDS.bomGearboxV1,
          workCenterId: SEED_IDS.wcCnc,
          warehouseId: SEED_IDS.whFg,
          plannedQty: 6,
          scheduledStart: '2026-05-01T08:00:00Z',
          scheduledEnd: '2026-05-02T17:00:00Z',
        },
      });
      assert.equal(r.status, 201);
      return r.json.data.id;
    };

    const [wo1, wo2] = await Promise.all([makeWo('WO-RACE-1'), makeWo('WO-RACE-2')]);
    const [res1, res2] = await Promise.all([
      ctx.req('POST', `/api/v1/work-orders/${wo1}/reserve`, { token: planner.accessToken }),
      ctx.req('POST', `/api/v1/work-orders/${wo2}/reserve`, { token: planner.accessToken }),
    ]);

    const statuses = [res1.status, res2.status].sort();
    assert.deepEqual(statuses, [200, 409], `Expected [200, 409] under race, got ${statuses}`);

    const steelBal = ctx.db.get('SELECT on_hand_qty, reserved_qty FROM stock_balances WHERE id = ?', [SEED_IDS.balSteel1]);
    assert.equal(steelBal.reserved_qty, 63);
    assert.ok(steelBal.reserved_qty <= steelBal.on_hand_qty);
  });

  it('executes full workflow (WO -> FG batch -> QC gate -> release -> dispatch -> traceability)', async () => {
    const planner = await ctx.login('planner@supplysphere.local');
    const qc = await ctx.login('quality@supplysphere.local');
    const wh = await ctx.login('warehouse@supplysphere.local');

    // Create WO for 4 gearboxes (42 kg steel, 16 bearings, 2 L oil)
    const wo = await ctx.req('POST', '/api/v1/work-orders', {
      token: planner.accessToken,
      body: {
        woNumber: 'WO-FLOW-100',
        finishedItemId: SEED_IDS.itemGearbox,
        bomId: SEED_IDS.bomGearboxV1,
        workCenterId: SEED_IDS.wcCnc,
        warehouseId: SEED_IDS.whFg,
        plannedQty: 4,
        scheduledStart: '2026-05-01T08:00:00Z',
        scheduledEnd: '2026-05-02T17:00:00Z',
      },
    });
    const woId = wo.json.data.id;
    assert.equal((await ctx.req('POST', `/api/v1/work-orders/${woId}/reserve`, { token: planner.accessToken })).status, 200);
    assert.equal((await ctx.req('POST', `/api/v1/work-orders/${woId}/release`, { token: planner.accessToken })).status, 200);

    const complete = await ctx.req('POST', `/api/v1/work-orders/${woId}/complete`, {
      token: planner.accessToken,
      body: { producedQty: 4, scrapQty: 0, targetBinId: SEED_IDS.binFgB1, outputBatchCode: 'FG-LOT-GX100-01' },
    });
    assert.equal(complete.status, 200);
    const fgBatchId = complete.json.data.outputBatch.id;
    assert.equal(complete.json.data.outputBatch.quality_status, 'pending');

    // Dispatch MUST be blocked while FG batch is pending QC
    const blockedDispatch = await ctx.req('POST', '/api/v1/dispatches', {
      token: wh.accessToken,
      body: { customerName: 'Acme Robotics', destination: 'Chicago, IL', warehouseId: SEED_IDS.whFg, lines: [{ batchId: fgBatchId, qty: 2 }] },
    });
    assert.equal(blockedDispatch.status, 409);

    // QC inspector releases FG batch
    const insp = await ctx.req('POST', '/api/v1/quality/inspections', {
      token: qc.accessToken,
      body: { batchId: fgBatchId, inspectionType: 'final', sampleSize: 4, defectCount: 0, disposition: 'passed', notes: 'All torque tests passed' },
    });
    assert.equal(insp.status, 201);
    assert.equal(insp.json.data.newStatus, 'released');

    // Dispatch succeeds now
    const shipped = await ctx.req('POST', '/api/v1/dispatches', {
      token: wh.accessToken,
      body: { customerName: 'Acme Robotics', destination: 'Chicago, IL', warehouseId: SEED_IDS.whFg, lines: [{ batchId: fgBatchId, qty: 2 }] },
    });
    assert.equal(shipped.status, 201);
    assert.equal(shipped.json.data.status, 'shipped');

    // Traceability graph connects raw steel batch -> FG batch -> customer dispatch!
    const trace = await ctx.req('GET', '/api/v1/batches/FG-LOT-GX100-01/traceability', { token: qc.accessToken });
    assert.equal(trace.status, 200);
    assert.equal(trace.json.data.upstream.length, 3);
    assert.equal(trace.json.data.dispatches.length, 1);
    assert.equal(trace.json.data.dispatches[0].customer_name, 'Acme Robotics');

    // Ledger reconciliation stays 100% consistent
    const rec = await ctx.req('GET', '/api/v1/inventory/reconcile', { token: wh.accessToken });
    assert.equal(rec.status, 200);
    assert.equal(rec.json.data.consistent, true);
  });

  it('enforces segregation of duties on escalated stock adjustments', async () => {
    const wh = await ctx.login('warehouse@supplysphere.local');
    const planner = await ctx.login('planner@supplysphere.local');
    const fin = await ctx.login('finance@supplysphere.local');

    // Planner has only 'read' scope on WH-RAW-01 -> blocked from requesting adjustment (403)
    const noScope = await ctx.req('POST', '/api/v1/inventory/adjustments', {
      token: planner.accessToken,
      body: { batchId: SEED_IDS.batchSteel1, qtyDelta: 500, reasonCode: 'found_stock', justification: 'No operate scope' },
    });
    assert.equal(noScope.status, 403);

    // Warehouse operator has 'operate' scope; 500 kg * $4.5 = $2,250 exceeds their $500 limit -> pending_approval
    const adj = await ctx.req('POST', '/api/v1/inventory/adjustments', {
      token: wh.accessToken,
      body: { batchId: SEED_IDS.batchSteel1, qtyDelta: 500, reasonCode: 'found_stock', justification: 'Annual cycle count surplus' },
    });
    assert.equal(adj.status, 201);
    assert.equal(adj.json.data.status, 'pending_approval');

    const selfApprove = await ctx.req('POST', `/api/v1/inventory/adjustments/${adj.json.data.id}/approve`, { token: wh.accessToken });
    assert.equal(selfApprove.status, 403);

    const finApprove = await ctx.req('POST', `/api/v1/inventory/adjustments/${adj.json.data.id}/approve`, { token: fin.accessToken });
    assert.equal(finApprove.status, 200);
    assert.equal(finApprove.json.data.status, 'approved');
  });

  it('verifies supplier webhooks (HMAC + dedup), barcode scan, CSV/EDI import, and DLQ replay', async () => {
    const fin = await ctx.login('finance@supplysphere.local');

    // Webhook bad signature -> 401
    const payloadStr = JSON.stringify({ eventId: 'evt-1', eventType: 'shipment.delayed', poNumber: 'PO-2026-0001', newExpectedDate: '2026-08-20', reason: 'Customs hold' });
    const badSig = await ctx.req('POST', '/api/v1/integrations/webhooks/supplier', { body: payloadStr, headers: { 'X-Webhook-Signature': 'sha256=bad' } });
    assert.equal(badSig.status, 401);

    // Valid signature -> processed; replay -> duplicate
    const goodSig = computeHmacSignature(payloadStr, config.supplierWebhookSecret);
    const ok = await ctx.req('POST', '/api/v1/integrations/webhooks/supplier', { body: payloadStr, headers: { 'X-Webhook-Signature': goodSig, 'X-Webhook-Event-Id': 'evt-1' } });
    assert.equal(ok.status, 200);
    assert.equal(ok.json.data.status, 'processed');
    assert.equal(ok.json.data.sideEffect, 'po_expected_date_updated');

    const dup = await ctx.req('POST', '/api/v1/integrations/webhooks/supplier', { body: payloadStr, headers: { 'X-Webhook-Signature': goodSig, 'X-Webhook-Event-Id': 'evt-1' } });
    assert.equal(dup.status, 200);
    assert.equal(dup.json.data.status, 'duplicate');

    // Barcode scan
    const scan = await ctx.req('POST', '/api/v1/integrations/barcode/scan', {
      token: fin.accessToken,
      body: { code: 'SS|SKU:RM-STL-001|LOT:LOT-STL-2026-001|QTY:10|UOM:kg' },
    });
    assert.equal(scan.status, 200);
    assert.equal(scan.json.data.valid, true);
    assert.equal(scan.json.data.matchedBatch.batch_code, 'LOT-STL-2026-001');

    // CSV/EDI import with 1 valid + 1 invalid row
    const csv = 'sku,name,category,base_uom,unit_cost\nRM-BOLT-09,Hex Bolt M10,raw_material,ea,0.45\nBAD SKU,No Cost,invalid_cat,zz,-5';
    const imp = await ctx.req('POST', '/api/v1/integrations/edi/items/import', { token: fin.accessToken, body: { csv } });
    assert.equal(imp.status, 200);
    assert.equal(imp.json.data.importedCount, 1);
    assert.equal(imp.json.data.errorCount, 1);

    // Background job retry -> dead_letter -> replay
    const enq = await ctx.req('POST', '/api/v1/jobs', { token: fin.accessToken, body: { jobType: 'simulate_failure', maxAttempts: 1 } });
    const jobId = enq.json.data.id;
    const processed = await processDueJobs(ctx.db);
    assert.equal(processed[0].status, 'dead_letter');

    const replayed = await ctx.req('POST', `/api/v1/jobs/${jobId}/replay`, { token: fin.accessToken });
    assert.equal(replayed.status, 200);
    assert.equal(replayed.json.data.status, 'pending');
  });

  it('supports supplier edit/history, PO edit/reject, damaged GRN quarantine, and low-stock alerts', async () => {
    const proc = await ctx.login('procurement@supplysphere.local');
    const wh = await ctx.login('warehouse@supplysphere.local');
    const fin = await ctx.login('finance@supplysphere.local');

    // Supplier edit + history
    const supUpd = await ctx.req('PATCH', `/api/v1/suppliers/${SEED_IDS.supApex}`, { token: proc.accessToken, body: { leadTimeDays: 6, rating: 4.9 } });
    assert.equal(supUpd.status, 200);
    assert.equal(supUpd.json.data.lead_time_days, 6);

    const hist = await ctx.req('GET', `/api/v1/suppliers/${SEED_IDS.supApex}/history`, { token: proc.accessToken });
    assert.equal(hist.status, 200);
    assert.ok(hist.json.data.purchaseOrderCount >= 1);

    // PO edit & reject
    const po = await ctx.req('POST', '/api/v1/purchase-orders', {
      token: proc.accessToken,
      body: { supplierId: SEED_IDS.supApex, warehouseId: SEED_IDS.whRaw, expectedDate: '2026-11-01', lines: [{ itemId: SEED_IDS.itemSteel, orderedQty: 50, uom: 'kg', unitPrice: 4.5 }] },
    });
    const poId = po.json.data.id;
    const edited = await ctx.req('PATCH', `/api/v1/purchase-orders/${poId}`, { token: proc.accessToken, body: { notes: 'Updated spec' } });
    assert.equal(edited.status, 200);
    const rejected = await ctx.req('POST', `/api/v1/purchase-orders/${poId}/reject`, { token: fin.accessToken, body: { reason: 'Budget hold' } });
    assert.equal(rejected.status, 200);
    assert.equal(rejected.json.data.status, 'cancelled');

    // Partial damaged GRN automatically splits damaged qty into QUARANTINE lot
    const grn = await ctx.req('POST', '/api/v1/goods-receipts', {
      token: wh.accessToken,
      headers: { 'Idempotency-Key': 'idem-grn-dmg-1' },
      body: { poId: SEED_IDS.poOpen, supplierDeliveryRef: 'DLV-DMG', lines: [{ poLineId: SEED_IDS.poLineSteel, binId: SEED_IDS.binRawA1, receivedQty: 20, damagedQty: 5, uom: 'kg', batchCode: 'LOT-DMG-TEST', autoRelease: true }] },
    });
    assert.equal(grn.status, 201);
    assert.equal(grn.json.data.lines[0].goodBaseQty, 15);
    assert.equal(grn.json.data.lines[0].damagedBaseQty, 5);
    assert.equal(grn.json.data.lines[0].quarantineBatchCode, 'LOT-DMG-TEST-DMG');

    const qBatch = ctx.db.get("SELECT quality_status, remaining_qty FROM batches WHERE batch_code = 'LOT-DMG-TEST-DMG'");
    assert.equal(qBatch.quality_status, 'quarantine');
    assert.equal(qBatch.remaining_qty, 5);

    // Low-stock alerts (steel 115 < 200 reorder pt!)
    const low = await ctx.req('GET', '/api/v1/inventory/low-stock', { token: proc.accessToken });
    assert.equal(low.status, 200);
    assert.ok(low.json.data.some((i) => i.sku === 'RM-STL-001'));
  });

  it('releases reservations cleanly on WO cancel, supports dispatch transitions, downtime, and 5-way race stress test', async () => {
    const planner = await ctx.login('planner@supplysphere.local');
    const qc = await ctx.login('quality@supplysphere.local');
    const wh = await ctx.login('warehouse@supplysphere.local');
    const fin = await ctx.login('finance@supplysphere.local');

    // WO reserve -> cancel releases reserved stock back to zero
    const woCancel = await ctx.req('POST', '/api/v1/work-orders', {
      token: planner.accessToken,
      body: { woNumber: 'WO-CANCEL-1', finishedItemId: SEED_IDS.itemGearbox, bomId: SEED_IDS.bomGearboxV1, workCenterId: SEED_IDS.wcCnc, warehouseId: SEED_IDS.whFg, plannedQty: 2, scheduledStart: '2026-06-01T08:00:00Z', scheduledEnd: '2026-06-02T17:00:00Z' },
    });
    assert.equal((await ctx.req('POST', `/api/v1/work-orders/${woCancel.json.data.id}/reserve`, { token: planner.accessToken })).status, 200);
    assert.equal((await ctx.req('POST', `/api/v1/work-orders/${woCancel.json.data.id}/cancel`, { token: planner.accessToken, body: { reason: 'Customer deferred' } })).status, 200);
    assert.equal(ctx.db.get('SELECT reserved_qty FROM stock_balances WHERE id = ?', [SEED_IDS.balSteel1]).reserved_qty, 0);

    // 5-way concurrent WO race: 100 kg steel available, each WO needs 31.5 kg -> EXACTLY 3 succeed (94.5 kg) and 2 fail (409)!
    const wos = await Promise.all(
      [1, 2, 3, 4, 5].map(async (i) => {
        const r = await ctx.req('POST', '/api/v1/work-orders', {
          token: planner.accessToken,
          body: { woNumber: `WO-5WAY-${i}`, finishedItemId: SEED_IDS.itemGearbox, bomId: SEED_IDS.bomGearboxV1, workCenterId: SEED_IDS.wcCnc, warehouseId: SEED_IDS.whFg, plannedQty: 3, scheduledStart: '2026-06-05T08:00:00Z', scheduledEnd: '2026-06-06T17:00:00Z' },
        });
        return r.json.data.id;
      })
    );
    const race = await Promise.all(wos.map((id) => ctx.req('POST', `/api/v1/work-orders/${id}/reserve`, { token: planner.accessToken })));
    assert.equal(race.filter((r) => r.status === 200).length, 3);
    assert.equal(race.filter((r) => r.status === 409).length, 2);
    const finalSteel = ctx.db.get('SELECT on_hand_qty, reserved_qty FROM stock_balances WHERE id = ?', [SEED_IDS.balSteel1]);
    assert.ok(finalSteel.reserved_qty <= finalSteel.on_hand_qty);

    // Dispatch state machine: ready -> shipped -> delivered
    const rel = await ctx.req('POST', `/api/v1/work-orders/${wos[0]}/release`, { token: planner.accessToken });
    assert.equal(rel.status, 200);
    const done = await ctx.req('POST', `/api/v1/work-orders/${wos[0]}/complete`, { token: planner.accessToken, body: { producedQty: 3, scrapQty: 0, targetBinId: SEED_IDS.binFgB1, outputBatchCode: 'FG-STATE-1' } });
    const fgId = done.json.data.outputBatch.id;
    await ctx.req('POST', '/api/v1/quality/inspections', { token: qc.accessToken, body: { batchId: fgId, inspectionType: 'final', sampleSize: 3, defectCount: 0, disposition: 'passed' } });

    const dsp = await ctx.req('POST', '/api/v1/dispatches', { token: wh.accessToken, body: { customerName: 'Beta Mfg', destination: 'Austin, TX', warehouseId: SEED_IDS.whFg, shipImmediately: false, lines: [{ batchId: fgId, qty: 2 }] } });
    assert.equal(dsp.status, 201);
    assert.equal(dsp.json.data.status, 'ready');
    assert.equal((await ctx.req('PATCH', `/api/v1/dispatches/${dsp.json.data.id}/status`, { token: wh.accessToken, body: { status: 'shipped' } })).status, 200);
    assert.equal((await ctx.req('PATCH', `/api/v1/dispatches/${dsp.json.data.id}/status`, { token: wh.accessToken, body: { status: 'delivered' } })).status, 200);

    // Downtime + executive KPIs
    assert.equal((await ctx.req('POST', '/api/v1/downtime', { token: planner.accessToken, body: { workCenterId: SEED_IDS.wcCnc, category: 'changeover', durationMinutes: 25, rootCause: 'Tool swap' } })).status, 201);
    const sum = await ctx.req('GET', '/api/v1/dashboard/summary', { token: fin.accessToken });
    assert.equal(sum.status, 200);
    assert.ok(sum.json.data.downtimeMinutes >= 120);
    assert.equal(sum.json.data.shippedDispatches, 1);
  });
});
