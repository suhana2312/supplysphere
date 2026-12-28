import { createApp } from './framework/app.mjs';
import { securityMiddleware, errorHandler, metrics } from './middleware/security.mjs';
import { authenticate, requireRoles } from './middleware/auth.mjs';
import { sendSuccess } from './utils/http.mjs';
import { createAuthService } from './services/auth.service.mjs';
import { createProcurementService } from './services/procurement.service.mjs';
import { createInventoryService } from './services/inventory.service.mjs';
import { createProductionService } from './services/production.service.mjs';
import { createQualityService } from './services/quality.service.mjs';
import { createDispatchService } from './services/dispatch.service.mjs';
import { createIntegrationsService } from './services/integrations.service.mjs';

export function buildApiApp(db) {
  const app = createApp();
  const auth = createAuthService(db);
  const procurement = createProcurementService(db);
  const inventory = createInventoryService(db);
  const production = createProductionService(db);
  const quality = createQualityService(db);
  const dispatch = createDispatchService(db);
  const integrations = createIntegrationsService(db);

  const authMw = authenticate(db);

  app.use(securityMiddleware);

  // ---- Root & Health, Readiness & Prometheus Metrics ----
  app.get('/', (_req, res) => {
    sendSuccess(res, 200, {
      service: 'SupplySphere Core Business API',
      version: '1.0.0',
      ui: process.env.WEB_URL || 'http://127.0.0.1:3100',
      endpoints: { health: '/health', ready: '/ready', metrics: '/metrics', apiBase: '/api/v1' },
    });
  });

  app.get('/health', (_req, res) => {
    sendSuccess(res, 200, { status: 'ok', service: 'supplysphere-api', uptimeSec: Math.round(process.uptime()) });
  });

  app.get('/ready', async (_req, res, next) => {
    try {
      await db.ping();
      sendSuccess(res, 200, { status: 'ready', dbDriver: db.driver });
    } catch (err) {
      next(err);
    }
  });

  app.get('/metrics', (_req, res) => {
    res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    res.status(200).send(metrics.toPrometheus());
  });

  // ---- Auth (Public + Authenticated) ----
  app.post('/api/v1/auth/login', (req, res) => {
    const out = auth.login(req.body, req);
    sendSuccess(res, 200, out);
  });

  app.post('/api/v1/auth/refresh', (req, res) => {
    const out = auth.refresh(req.body);
    sendSuccess(res, 200, out);
  });

  app.post('/api/v1/auth/logout', authMw, (req, res) => {
    sendSuccess(res, 200, auth.logout(req.body, req));
  });

  app.get('/api/v1/auth/me', authMw, (req, res) => {
    sendSuccess(res, 200, {
      id: req.user.id,
      email: req.user.email,
      fullName: req.user.full_name,
      role: req.user.role_code,
      plantId: req.user.plant_id,
      supplierId: req.user.supplier_id,
      poApprovalLimit: req.user.po_approval_limit,
      adjustmentApprovalLimit: req.user.adjustment_approval_limit,
      warehouseScopes: req.user.warehouseScopes,
    });
  });

  // ---- Suppliers ----
  app.get('/api/v1/suppliers', authMw, (req, res) => {
    sendSuccess(res, 200, procurement.listSuppliers(req.query, req.user));
  });

  app.post('/api/v1/suppliers', authMw, requireRoles('procurement_officer', 'finance_officer'), (req, res) => {
    sendSuccess(res, 201, procurement.createSupplier(req.body, req));
  });

  app.patch('/api/v1/suppliers/:id', authMw, requireRoles('procurement_officer', 'finance_officer'), (req, res) => {
    sendSuccess(res, 200, procurement.updateSupplier(req.params.id, req.body, req));
  });

  app.get('/api/v1/suppliers/:id/history', authMw, (req, res) => {
    sendSuccess(res, 200, procurement.getSupplierHistory(req.params.id, req.user));
  });

  // ---- Purchase Orders ----
  app.get('/api/v1/purchase-orders', authMw, (req, res) => {
    sendSuccess(res, 200, procurement.listPurchaseOrders(req.query, req.user));
  });

  app.get('/api/v1/purchase-orders/:id', authMw, (req, res) => {
    sendSuccess(res, 200, procurement.getPurchaseOrder(req.params.id, req.user));
  });

  app.post('/api/v1/purchase-orders', authMw, requireRoles('procurement_officer', 'production_planner', 'finance_officer'), async (req, res) => {
    const out = await procurement.createPurchaseOrder(req.body, req);
    sendSuccess(res, out.idempotentReplay ? 200 : 201, out.po, { idempotentReplay: out.idempotentReplay });
  });

  app.patch('/api/v1/purchase-orders/:id', authMw, requireRoles('procurement_officer', 'production_planner', 'finance_officer'), async (req, res) => {
    sendSuccess(res, 200, await procurement.updatePurchaseOrder(req.params.id, req.body, req));
  });

  app.post('/api/v1/purchase-orders/:id/approve', authMw, requireRoles('procurement_officer', 'production_planner', 'finance_officer'), (req, res) => {
    sendSuccess(res, 200, procurement.approvePurchaseOrder(req.params.id, req));
  });

  app.post('/api/v1/purchase-orders/:id/reject', authMw, requireRoles('procurement_officer', 'finance_officer'), (req, res) => {
    sendSuccess(res, 200, procurement.rejectPurchaseOrder(req.params.id, req.body, req));
  });

  app.post('/api/v1/purchase-orders/:id/acknowledge', authMw, requireRoles('supplier', 'procurement_officer'), (req, res) => {
    sendSuccess(res, 200, procurement.acknowledgePurchaseOrder(req.params.id, req.body, req));
  });

  // ---- Goods Receipts (Idempotent) ----
  app.get('/api/v1/goods-receipts', authMw, requireRoles('warehouse_operator', 'procurement_officer', 'quality_inspector', 'finance_officer'), (req, res) => {
    sendSuccess(res, 200, procurement.listGoodsReceipts(req.query));
  });

  app.post('/api/v1/goods-receipts', authMw, requireRoles('warehouse_operator', 'finance_officer'), async (req, res) => {
    const out = await procurement.receiveGoods(req.body, req);
    sendSuccess(res, out.idempotentReplay ? 200 : 201, out.grn, { idempotentReplay: out.idempotentReplay });
  });

  // ---- Warehouses, Items, Inventory Ledger & Balances ----
  app.get('/api/v1/warehouses', authMw, requireRoles('warehouse_operator', 'production_planner', 'procurement_officer', 'quality_inspector', 'finance_officer'), (_req, res) => {
    sendSuccess(res, 200, inventory.listWarehouses());
  });

  app.post('/api/v1/warehouses', authMw, requireRoles('finance_officer', 'warehouse_operator'), (req, res) => {
    sendSuccess(res, 201, inventory.createWarehouse(req.body, req));
  });

  app.post('/api/v1/warehouses/:id/bins', authMw, requireRoles('finance_officer', 'warehouse_operator'), (req, res) => {
    sendSuccess(res, 201, inventory.createBin(req.params.id, req.body, req));
  });

  app.get('/api/v1/batches', authMw, requireRoles('warehouse_operator', 'production_planner', 'procurement_officer', 'quality_inspector', 'finance_officer'), (req, res) => {
    sendSuccess(res, 200, inventory.listBatches(req.query));
  });

  app.get('/api/v1/inventory/low-stock', authMw, requireRoles('warehouse_operator', 'production_planner', 'procurement_officer', 'finance_officer'), (_req, res) => {
    sendSuccess(res, 200, inventory.listLowStockAlerts());
  });

  app.get('/api/v1/inventory/adjustments', authMw, requireRoles('warehouse_operator', 'production_planner', 'finance_officer'), (req, res) => {
    sendSuccess(res, 200, inventory.listAdjustments(req.query));
  });

  app.post('/api/v1/inventory/adjustments/:id/reject', authMw, requireRoles('production_planner', 'finance_officer'), (req, res) => {
    sendSuccess(res, 200, inventory.rejectAdjustment(req.params.id, req.body, req));
  });

  app.get('/api/v1/items', authMw, (req, res) => {
    sendSuccess(res, 200, inventory.listItems(req.query));
  });

  app.get('/api/v1/inventory/balances', authMw, requireRoles('warehouse_operator', 'production_planner', 'procurement_officer', 'quality_inspector', 'finance_officer'), (req, res) => {
    sendSuccess(res, 200, inventory.listStockBalances(req.query));
  });

  app.get('/api/v1/inventory/ledger', authMw, requireRoles('warehouse_operator', 'production_planner', 'quality_inspector', 'finance_officer'), (req, res) => {
    sendSuccess(res, 200, inventory.getLedger(req.query));
  });

  app.get('/api/v1/inventory/reconcile', authMw, requireRoles('warehouse_operator', 'finance_officer'), (_req, res) => {
    sendSuccess(res, 200, inventory.reconcileStock());
  });

  app.get('/api/v1/inventory/convert', authMw, (req, res) => {
    sendSuccess(res, 200, inventory.convertPreview(req.query.qty, req.query.from, req.query.to));
  });

  app.post('/api/v1/inventory/adjustments', authMw, requireRoles('warehouse_operator', 'production_planner', 'finance_officer'), async (req, res) => {
    const out = await inventory.requestAdjustment(req.body, req);
    sendSuccess(res, out.idempotentReplay ? 200 : 201, out.adjustment, { idempotentReplay: out.idempotentReplay });
  });

  app.post('/api/v1/inventory/adjustments/:id/approve', authMw, requireRoles('production_planner', 'finance_officer'), async (req, res) => {
    sendSuccess(res, 200, await inventory.approveAdjustment(req.params.id, req));
  });

  app.get('/api/v1/batches/:codeOrId/traceability', authMw, requireRoles('warehouse_operator', 'production_planner', 'quality_inspector', 'finance_officer'), (req, res) => {
    sendSuccess(res, 200, inventory.getBatchTraceability(req.params.codeOrId));
  });

  // ---- BOMs, Work Centers, Downtime & Production Work Orders ----
  app.get('/api/v1/work-centers', authMw, (_req, res) => {
    sendSuccess(res, 200, production.listWorkCenters());
  });

  app.get('/api/v1/downtime', authMw, (_req, res) => {
    sendSuccess(res, 200, production.listDowntimeEvents());
  });

  app.post('/api/v1/downtime', authMw, requireRoles('production_planner', 'warehouse_operator', 'finance_officer'), (req, res) => {
    sendSuccess(res, 201, production.recordDowntimeEvent(req.body, req));
  });

  app.get('/api/v1/boms', authMw, (_req, res) => {
    sendSuccess(res, 200, production.listBoms());
  });

  app.post('/api/v1/boms', authMw, requireRoles('production_planner', 'finance_officer'), (req, res) => {
    sendSuccess(res, 201, production.createBom(req.body, req));
  });

  app.post('/api/v1/boms/:id/activate', authMw, requireRoles('production_planner', 'finance_officer'), (req, res) => {
    sendSuccess(res, 200, production.activateBom(req.params.id, req));
  });

  app.post('/api/v1/boms/:id/validate', authMw, requireRoles('production_planner', 'finance_officer'), (req, res) => {
    sendSuccess(res, 200, production.validateBomForProduction(req.params.id, Number(req.body.plannedQty || 1)));
  });

  app.get('/api/v1/work-orders', authMw, requireRoles('production_planner', 'warehouse_operator', 'quality_inspector', 'finance_officer'), (req, res) => {
    sendSuccess(res, 200, production.listWorkOrders(req.query));
  });

  app.post('/api/v1/work-orders', authMw, requireRoles('production_planner', 'finance_officer'), (req, res) => {
    sendSuccess(res, 201, production.createWorkOrder(req.body, req));
  });

  app.post('/api/v1/work-orders/:id/reserve', authMw, requireRoles('production_planner', 'warehouse_operator'), async (req, res) => {
    const out = await production.reserveMaterials(req.params.id, req);
    sendSuccess(res, 200, out, { idempotentReplay: out.idempotentReplay });
  });

  app.post('/api/v1/work-orders/:id/release', authMw, requireRoles('production_planner'), (req, res) => {
    sendSuccess(res, 200, production.releaseWorkOrder(req.params.id, req));
  });

  app.post('/api/v1/work-orders/:id/cancel', authMw, requireRoles('production_planner', 'finance_officer'), async (req, res) => {
    sendSuccess(res, 200, await production.cancelWorkOrder(req.params.id, req.body, req));
  });

  app.post('/api/v1/work-orders/:id/complete', authMw, requireRoles('production_planner', 'warehouse_operator'), async (req, res) => {
    sendSuccess(res, 200, await production.completeWorkOrder(req.params.id, req.body, req));
  });

  // ---- Quality Inspections ----
  app.get('/api/v1/quality/inspections', authMw, (req, res) => {
    sendSuccess(res, 200, quality.listInspections(req.query));
  });

  app.post('/api/v1/quality/inspections', authMw, requireRoles('quality_inspector'), async (req, res) => {
    sendSuccess(res, 201, await quality.recordInspection(req.body, req));
  });

  // ---- Dispatch ----
  app.get('/api/v1/dispatches', authMw, requireRoles('warehouse_operator', 'production_planner', 'finance_officer'), (req, res) => {
    sendSuccess(res, 200, dispatch.listDispatches(req.query));
  });

  app.post('/api/v1/dispatches', authMw, requireRoles('warehouse_operator', 'finance_officer'), async (req, res) => {
    const out = await dispatch.createDispatch(req.body, req);
    sendSuccess(res, out.idempotentReplay ? 200 : 201, out.dispatch, { idempotentReplay: out.idempotentReplay });
  });

  app.patch('/api/v1/dispatches/:id/status', authMw, requireRoles('warehouse_operator', 'finance_officer'), async (req, res) => {
    sendSuccess(res, 200, await dispatch.updateDispatchStatus(req.params.id, req.body, req));
  });

  // ---- Integrations: Webhooks, Mock Carrier, Barcode/QR, CSV/EDI ----
  app.get('/api/v1/integrations/webhooks', authMw, requireRoles('finance_officer', 'procurement_officer'), (_req, res) => {
    const rows = db.all('SELECT id, provider, event_id, event_type, signature_valid, status, received_at FROM webhook_events ORDER BY received_at DESC LIMIT 50');
    sendSuccess(res, 200, rows);
  });
  app.post('/api/v1/integrations/webhooks/supplier', (req, res) => {
    sendSuccess(res, 200, integrations.handleSupplierWebhook(req.rawBody || JSON.stringify(req.body), req.body, req.headers, req));
  });

  app.post('/api/v1/integrations/shipping/labels', authMw, requireRoles('warehouse_operator', 'procurement_officer', 'finance_officer'), async (req, res) => {
    sendSuccess(res, 201, await integrations.bookShippingLabel(req.body));
  });

  app.post('/api/v1/integrations/barcode/scan', authMw, (req, res) => {
    sendSuccess(res, 200, integrations.scanBarcode(req.body));
  });

  app.post('/api/v1/integrations/edi/items/import', authMw, requireRoles('procurement_officer', 'production_planner', 'finance_officer'), (req, res) => {
    sendSuccess(res, 200, integrations.importItemsCsv(req.body.csv, req));
  });

  app.get('/api/v1/integrations/edi/items/export', authMw, (_req, res) => {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.status(200).send(integrations.exportItemsCsv());
  });

  // ---- Background Jobs & DLQ ----
  app.get('/api/v1/jobs', authMw, requireRoles('production_planner', 'finance_officer'), (req, res) => {
    sendSuccess(res, 200, integrations.listJobs(req.query.status));
  });

  app.post('/api/v1/jobs', authMw, requireRoles('production_planner', 'finance_officer'), (req, res) => {
    const out = integrations.enqueueJob(req.body);
    sendSuccess(res, out.idempotentReplay ? 200 : 201, out.job, { idempotentReplay: out.idempotentReplay });
  });

  app.post('/api/v1/jobs/:id/replay', authMw, requireRoles('finance_officer', 'production_planner'), (req, res) => {
    sendSuccess(res, 200, integrations.replayDeadLetterJob(req.params.id));
  });

  // ---- Audit Logs & Executive Summary ----
  app.get('/api/v1/audit-logs', authMw, requireRoles('finance_officer', 'quality_inspector'), (req, res) => {
    const limit = Math.min(200, Number(req.query.limit || 50));
    const logs = db.all('SELECT * FROM audit_logs ORDER BY id DESC LIMIT ?', [limit]);
    sendSuccess(res, 200, logs);
  });

  app.get('/api/v1/dashboard/summary', authMw, (_req, res) => {
    const totalSuppliers = db.get('SELECT COUNT(*) AS cnt FROM suppliers').cnt;
    const totalPos = db.get('SELECT COUNT(*) AS cnt FROM purchase_orders').cnt;
    const pendingPoApprovals = db.get("SELECT COUNT(*) AS cnt FROM purchase_orders WHERE status = 'pending_approval'").cnt;
    const pendingAdjApprovals = db.get("SELECT COUNT(*) AS cnt FROM stock_adjustments WHERE status = 'pending_approval'").cnt;
    const openPos = db.get("SELECT COUNT(*) AS cnt, COALESCE(SUM(total_amount),0) AS val FROM purchase_orders WHERE status IN ('approved','acknowledged','partially_received')");
    const activeWos = db.get("SELECT COUNT(*) AS cnt FROM work_orders WHERE status IN ('planned','reserved','released','in_progress')").cnt;
    const completedWos = db.get("SELECT COUNT(*) AS cnt, COALESCE(SUM(produced_qty),0) AS produced, COALESCE(SUM(scrap_qty),0) AS scrap FROM work_orders WHERE status IN ('completed','closed')");
    const holdBatches = db.get("SELECT COUNT(*) AS cnt FROM batches WHERE quality_status IN ('hold','quarantine','pending')").cnt;
    const qcTotals = db.get("SELECT COALESCE(SUM(sample_size),0) AS samples, COALESCE(SUM(defect_count),0) AS defects FROM quality_inspections");
    const invVal = db.get("SELECT COALESCE(SUM(sb.on_hand_qty * i.unit_cost), 0) AS val FROM stock_balances sb JOIN items i ON i.id = sb.item_id");
    const lowStock = inventory.listLowStockAlerts();
    const dispatches = db.get("SELECT COUNT(*) AS cnt FROM dispatches WHERE status IN ('shipped','delivered')").cnt;
    const totalDispatches = db.get('SELECT COUNT(*) AS cnt FROM dispatches').cnt;
    const downtimeMin = db.get('SELECT COALESCE(SUM(duration_minutes),0) AS mins FROM downtime_events').mins;
    const deadLetters = db.get("SELECT COUNT(*) AS cnt FROM job_queue WHERE status = 'dead_letter'").cnt;
    const rejectionRatePct = qcTotals.samples > 0 ? Number(((qcTotals.defects / qcTotals.samples) * 100).toFixed(2)) : 0;
    const yieldBase = completedWos.produced + completedWos.scrap;
    const productionYieldPct = yieldBase > 0 ? Number(((completedWos.produced / yieldBase) * 100).toFixed(2)) : 100;
    const fulfillmentRatePct = totalDispatches > 0 ? Number(((dispatches / totalDispatches) * 100).toFixed(2)) : 100;

    sendSuccess(res, 200, {
      totalSuppliers,
      totalPurchaseOrders: totalPos,
      pendingApprovals: pendingPoApprovals + pendingAdjApprovals,
      pendingPoApprovals,
      pendingAdjApprovals,
      openPurchaseOrders: openPos.cnt,
      openPoValueUsd: Number(openPos.val.toFixed(2)),
      activeWorkOrders: activeWos,
      completedWorkOrders: completedWos.cnt,
      batchesPendingOrHold: holdBatches,
      inventoryValueUsd: Number(invVal.val.toFixed(2)),
      lowStockItems: lowStock.length,
      shippedDispatches: dispatches,
      qualityRejectionRatePct: rejectionRatePct,
      productionYieldPct,
      fulfillmentRatePct,
      downtimeMinutes: downtimeMin,
      deadLetterJobs: deadLetters,
    });
  });

  app.use(errorHandler);
  return app;
}
