import crypto from 'node:crypto';
import { errors, parsePagination, roundMoney, roundQty } from '../utils/http.mjs';
import { assertPositiveNumber, convertUnit, requireFields } from '../utils/units.mjs';
import { assertWarehouseAccess, writeAudit } from '../middleware/auth.mjs';

export function createInventoryService(db) {
  return {
    listWarehouses() {
      const whs = db.all('SELECT * FROM warehouses ORDER BY code');
      for (const w of whs) {
        w.bins = db.all('SELECT * FROM storage_bins WHERE warehouse_id = ? ORDER BY code', [w.id]);
      }
      return whs;
    },

    createWarehouse(body, req) {
      requireFields(body, ['code', 'name', 'type']);
      const allowed = ['raw_material', 'wip', 'finished_goods', 'quarantine', 'general'];
      if (!allowed.includes(body.type)) throw errors.validation(`type must be one of: ${allowed.join(', ')}`);
      const plant = body.plantId
        ? db.get('SELECT id FROM plants WHERE id = ?', [body.plantId])
        : db.get('SELECT id FROM plants LIMIT 1');
      if (!plant) throw errors.notFound('Plant not found');
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      db.run(
        `INSERT INTO warehouses (id, plant_id, code, name, type, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
        [id, plant.id, String(body.code).trim().toUpperCase(), String(body.name).trim(), body.type, now, now]
      );
      const created = db.get('SELECT * FROM warehouses WHERE id = ?', [id]);
      writeAudit(db, { req, action: 'warehouse.create', entityType: 'warehouse', entityId: id, afterState: created });
      return created;
    },

    createBin(warehouseId, body, req) {
      requireFields(body, ['code', 'zone', 'rack', 'level', 'capacityQty']);
      const wh = db.get('SELECT * FROM warehouses WHERE id = ?', [warehouseId]);
      if (!wh) throw errors.notFound('Warehouse not found');
      const id = crypto.randomUUID();
      const cap = assertPositiveNumber(body.capacityQty, 'capacityQty');
      db.run(
        `INSERT INTO storage_bins (id, warehouse_id, code, zone, rack, level, capacity_qty, is_quarantine, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        [id, warehouseId, String(body.code).trim().toUpperCase(), body.zone, body.rack, body.level, cap, body.isQuarantine ? 1 : 0]
      );
      const created = db.get('SELECT * FROM storage_bins WHERE id = ?', [id]);
      writeAudit(db, { req, action: 'bin.create', entityType: 'storage_bin', entityId: id, afterState: created });
      return created;
    },

    listLowStockAlerts() {
      const rows = db.all(
        `SELECT i.id, i.sku, i.name, i.category, i.base_uom, i.reorder_point, i.safety_stock, i.unit_cost, i.lead_time_days,
                COALESCE((SELECT SUM(sb.on_hand_qty - sb.reserved_qty)
                          FROM stock_balances sb JOIN batches b ON b.id = sb.batch_id
                          WHERE sb.item_id = i.id AND b.quality_status = 'released'), 0) AS available_released_qty
         FROM items i WHERE i.is_active = 1 AND i.reorder_point > 0
         ORDER BY i.sku`
      );
      return rows
        .map((r) => ({
          ...r,
          available_released_qty: roundQty(r.available_released_qty),
          deficit: roundQty(Math.max(0, r.reorder_point - r.available_released_qty)),
          severity: r.available_released_qty <= r.safety_stock ? 'critical' : r.available_released_qty <= r.reorder_point ? 'warning' : 'ok',
        }))
        .filter((r) => r.severity !== 'ok');
    },

    listAdjustments(query) {
      const where = query.status ? 'WHERE sa.status = ?' : '';
      const params = query.status ? [query.status] : [];
      return db.all(
        `SELECT sa.*, i.sku, i.name AS item_name, b.batch_code, u.full_name AS requested_by_name, au.full_name AS approved_by_name
         FROM stock_adjustments sa
         JOIN items i ON i.id = sa.item_id
         JOIN batches b ON b.id = sa.batch_id
         JOIN users u ON u.id = sa.requested_by
         LEFT JOIN users au ON au.id = sa.approved_by
         ${where}
         ORDER BY sa.created_at DESC LIMIT 100`,
        params
      );
    },

    rejectAdjustment(adjId, body, req) {
      const adj = db.get('SELECT * FROM stock_adjustments WHERE id = ?', [adjId]);
      if (!adj) throw errors.notFound('Stock adjustment not found');
      if (adj.status !== 'pending_approval') throw errors.conflict(`Adjustment is already '${adj.status}'`);
      const now = new Date().toISOString();
      db.run("UPDATE stock_adjustments SET status = 'rejected', approved_by = ?, resolved_at = ? WHERE id = ?", [req.user.id, now, adjId]);
      const updated = db.get('SELECT * FROM stock_adjustments WHERE id = ?', [adjId]);
      writeAudit(db, { req, action: 'stock_adjustment.reject', entityType: 'stock_adjustment', entityId: adjId, beforeState: adj, afterState: { ...updated, reason: body?.reason || '' } });
      return updated;
    },

    listBatches(query) {
      const clauses = [];
      const params = [];
      if (query.qualityStatus) { clauses.push('b.quality_status = ?'); params.push(query.qualityStatus); }
      if (query.itemId) { clauses.push('b.item_id = ?'); params.push(query.itemId); }
      const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
      return db.all(
        `SELECT b.*, i.sku, i.name AS item_name, w.code AS warehouse_code, bin.code AS bin_code,
                COALESCE((SELECT sb.on_hand_qty - sb.reserved_qty FROM stock_balances sb WHERE sb.batch_id = b.id LIMIT 1), 0) AS available_qty
         FROM batches b
         JOIN items i ON i.id = b.item_id
         JOIN warehouses w ON w.id = b.warehouse_id
         JOIN storage_bins bin ON bin.id = b.bin_id
         ${where}
         ORDER BY b.received_at DESC LIMIT 200`,
        params
      );
    },

    listItems(query) {
      const { page, limit, offset } = parsePagination(query);
      const where = query.category ? 'WHERE category = ?' : '';
      const params = query.category ? [query.category] : [];
      const total = db.get(`SELECT COUNT(*) AS cnt FROM items ${where}`, params).cnt;
      const items = db.all(
        `SELECT * FROM items ${where} ORDER BY sku LIMIT ? OFFSET ?`,
        [...params, limit, offset]
      );
      return { items, pagination: { page, limit, total } };
    },

    listStockBalances(query) {
      const clauses = [];
      const params = [];
      if (query.itemId) { clauses.push('sb.item_id = ?'); params.push(query.itemId); }
      if (query.warehouseId) { clauses.push('sb.warehouse_id = ?'); params.push(query.warehouseId); }
      if (query.qualityStatus) { clauses.push('b.quality_status = ?'); params.push(query.qualityStatus); }
      const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
      return db.all(
        `SELECT sb.*,
                round(sb.on_hand_qty - sb.reserved_qty, 4) AS available_qty,
                i.sku, i.name AS item_name, i.base_uom, i.unit_cost, i.reorder_point, i.safety_stock,
                w.code AS warehouse_code, w.name AS warehouse_name,
                bin.code AS bin_code,
                b.batch_code, b.quality_status, b.received_at, b.expiry_date
         FROM stock_balances sb
         JOIN items i ON i.id = sb.item_id
         JOIN warehouses w ON w.id = sb.warehouse_id
         JOIN storage_bins bin ON bin.id = sb.bin_id
         JOIN batches b ON b.id = sb.batch_id
         ${where}
         ORDER BY i.sku, b.received_at ASC`,
        params
      );
    },

    getLedger(query) {
      const { page, limit, offset } = parsePagination(query);
      const clauses = [];
      const params = [];
      if (query.itemId) { clauses.push('l.item_id = ?'); params.push(query.itemId); }
      if (query.batchId) { clauses.push('l.batch_id = ?'); params.push(query.batchId); }
      if (query.movementType) { clauses.push('l.movement_type = ?'); params.push(query.movementType); }
      const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
      const total = db.get(`SELECT COUNT(*) AS cnt FROM inventory_ledger l ${where}`, params).cnt;
      const items = db.all(
        `SELECT l.*, i.sku, i.name AS item_name, b.batch_code, u.full_name AS actor_name
         FROM inventory_ledger l
         JOIN items i ON i.id = l.item_id
         JOIN batches b ON b.id = l.batch_id
         JOIN users u ON u.id = l.actor_id
         ${where}
         ORDER BY l.id DESC
         LIMIT ? OFFSET ?`,
        [...params, limit, offset]
      );
      return { items, pagination: { page, limit, total } };
    },

    /**
     * Reconciles materialized stock_balances against the immutable inventory_ledger SUM(qty_delta).
     * Core tool for Incident Simulation (Assessment 15: stock mismatch investigation).
     */
    reconcileStock() {
      const rows = db.all(
        `SELECT sb.id AS balance_id, i.sku, b.batch_code,
                sb.on_hand_qty,
                COALESCE((SELECT ROUND(SUM(qty_delta), 4) FROM inventory_ledger l WHERE l.batch_id = sb.batch_id AND l.bin_id = sb.bin_id), 0) AS ledger_sum
         FROM stock_balances sb
         JOIN items i ON i.id = sb.item_id
         JOIN batches b ON b.id = sb.batch_id`
      );
      const mismatches = rows
        .map((r) => ({ ...r, drift: roundQty(r.on_hand_qty - r.ledger_sum) }))
        .filter((r) => Math.abs(r.drift) > 0.0001);
      return {
        checkedBalances: rows.length,
        consistent: mismatches.length === 0,
        mismatches,
        checkedAt: new Date().toISOString(),
      };
    },

    /**
     * Auditable stock adjustment with server-side approval limit enforcement.
     * Small adjustments within the user's limit auto-approve; larger ones go to pending_approval.
     */
    async requestAdjustment(body, req) {
      requireFields(body, ['batchId', 'qtyDelta', 'reasonCode', 'justification']);
      const qtyDelta = Number(body.qtyDelta);
      if (!Number.isFinite(qtyDelta) || qtyDelta === 0) {
        throw errors.validation('qtyDelta must be a non-zero number');
      }
      const idempotencyKey = req.headers['idempotency-key'] || body.idempotencyKey || null;

      return db.transaction(() => {
        if (idempotencyKey) {
          const dup = db.get('SELECT * FROM stock_adjustments WHERE idempotency_key = ?', [idempotencyKey]);
          if (dup) return { adjustment: dup, idempotentReplay: true };
        }
        const batch = db.get('SELECT * FROM batches WHERE id = ?', [body.batchId]);
        if (!batch) throw errors.notFound('Batch not found');
        assertWarehouseAccess(req.user, batch.warehouse_id, 'operate');

        const item = db.get('SELECT * FROM items WHERE id = ?', [batch.item_id]);
        const estimatedValue = roundMoney(Math.abs(qtyDelta) * Number(item.unit_cost));
        const withinLimit = estimatedValue <= Number(req.user.adjustment_approval_limit);
        const now = new Date().toISOString();
        const adjId = crypto.randomUUID();
        const adjNum = `ADJ-${new Date().getUTCFullYear()}-${String(crypto.randomInt(10000, 99999))}`;

        db.run(
          `INSERT INTO stock_adjustments (id, adjustment_number, item_id, warehouse_id, bin_id, batch_id, qty_delta, estimated_value, reason_code, justification, status, requested_by, approved_by, idempotency_key, created_at, resolved_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            adjId, adjNum, batch.item_id, batch.warehouse_id, batch.bin_id, batch.id,
            qtyDelta, estimatedValue, body.reasonCode, String(body.justification).trim(),
            withinLimit ? 'approved' : 'pending_approval',
            req.user.id, withinLimit ? req.user.id : null, idempotencyKey, now, withinLimit ? now : null,
          ]
        );

        if (withinLimit) {
          applyAdjustmentTx(db, adjId, req);
        }

        const adj = db.get('SELECT * FROM stock_adjustments WHERE id = ?', [adjId]);
        writeAudit(db, { req, action: withinLimit ? 'stock_adjustment.apply' : 'stock_adjustment.request', entityType: 'stock_adjustment', entityId: adjId, afterState: adj });
        return { adjustment: adj, idempotentReplay: false };
      });
    },

    async approveAdjustment(adjId, req) {
      return db.transaction(() => {
        const adj = db.get('SELECT * FROM stock_adjustments WHERE id = ?', [adjId]);
        if (!adj) throw errors.notFound('Stock adjustment not found');
        if (adj.status !== 'pending_approval') {
          throw errors.conflict(`Adjustment is already '${adj.status}'`);
        }
        if (Number(adj.estimated_value) > Number(req.user.adjustment_approval_limit)) {
          throw errors.forbidden(
            `Adjustment value (${adj.estimated_value}) exceeds role '${req.user.role_code}' limit (${req.user.adjustment_approval_limit})`
          );
        }
        // Segregation of duties: requester cannot approve own escalated adjustment
        if (adj.requested_by === req.user.id) {
          throw errors.forbidden('Segregation of duties: requester cannot approve their own escalated adjustment');
        }
        const now = new Date().toISOString();
        db.run("UPDATE stock_adjustments SET status = 'approved', approved_by = ?, resolved_at = ? WHERE id = ?", [
          req.user.id, now, adjId,
        ]);
        applyAdjustmentTx(db, adjId, req);
        const updated = db.get('SELECT * FROM stock_adjustments WHERE id = ?', [adjId]);
        writeAudit(db, { req, action: 'stock_adjustment.approve', entityType: 'stock_adjustment', entityId: adjId, beforeState: adj, afterState: updated });
        return updated;
      });
    },

    getBatchTraceability(batchCodeOrId) {
      const batch = db.get(
        `SELECT b.*, i.sku, i.name AS item_name, s.name AS supplier_name, w.code AS warehouse_code, bin.code AS bin_code
         FROM batches b
         JOIN items i ON i.id = b.item_id
         LEFT JOIN suppliers s ON s.id = b.supplier_id
         JOIN warehouses w ON w.id = b.warehouse_id
         JOIN storage_bins bin ON bin.id = b.bin_id
         WHERE b.id = ? OR b.batch_code = ?`,
        [batchCodeOrId, batchCodeOrId]
      );
      if (!batch) throw errors.notFound('Batch not found');

      // Backward trace: raw material parent batches used to make this batch
      const upstream = db.all(
        `SELECT g.consumed_qty, g.work_order_id, wo.wo_number, b.id AS batch_id, b.batch_code, b.quality_status, i.sku, i.name AS item_name, s.name AS supplier_name
         FROM batch_genealogy g
         JOIN batches b ON b.id = g.parent_batch_id
         JOIN items i ON i.id = b.item_id
         LEFT JOIN suppliers s ON s.id = b.supplier_id
         JOIN work_orders wo ON wo.id = g.work_order_id
         WHERE g.child_batch_id = ?`,
        [batch.id]
      );

      // Forward trace: finished-good child batches that consumed this batch
      const downstream = db.all(
        `SELECT g.consumed_qty, g.work_order_id, wo.wo_number, b.id AS batch_id, b.batch_code, b.quality_status, i.sku, i.name AS item_name
         FROM batch_genealogy g
         JOIN batches b ON b.id = g.child_batch_id
         JOIN items i ON i.id = b.item_id
         JOIN work_orders wo ON wo.id = g.work_order_id
         WHERE g.parent_batch_id = ?`,
        [batch.id]
      );

      // Dispatches that shipped this batch
      const dispatches = db.all(
        `SELECT d.dispatch_number, d.customer_name, d.destination, d.status, d.shipped_at, dl.qty
         FROM dispatch_lines dl
         JOIN dispatches d ON d.id = dl.dispatch_id
         WHERE dl.batch_id = ?`,
        [batch.id]
      );

      const inspections = db.all(
        'SELECT inspection_number, inspection_type, sample_size, defect_count, disposition, notes, inspected_at FROM quality_inspections WHERE batch_id = ? ORDER BY inspected_at DESC',
        [batch.id]
      );

      const ledger = db.all(
        'SELECT movement_type, qty_delta, reserved_delta, balance_after, reference_type, reference_id, reason, created_at FROM inventory_ledger WHERE batch_id = ? ORDER BY id ASC',
        [batch.id]
      );

      return { batch, upstream, downstream, dispatches, inspections, ledger };
    },

    convertPreview(qty, fromUom, toUom) {
      const n = assertPositiveNumber(qty, 'qty');
      return { qty: n, fromUom, toUom, convertedQty: convertUnit(db, n, fromUom, toUom) };
    },
  };
}

function applyAdjustmentTx(db, adjId, req) {
  const adj = db.get('SELECT * FROM stock_adjustments WHERE id = ?', [adjId]);
  const bal = db.get(
    'SELECT * FROM stock_balances WHERE item_id = ? AND warehouse_id = ? AND bin_id = ? AND batch_id = ?',
    [adj.item_id, adj.warehouse_id, adj.bin_id, adj.batch_id]
  );
  if (!bal) throw errors.notFound('Stock balance record not found');
  const nextOnHand = roundQty(Number(bal.on_hand_qty) + Number(adj.qty_delta));
  if (nextOnHand < 0 || nextOnHand < Number(bal.reserved_qty) - 0.0001) {
    throw errors.conflict('Adjustment would drive balance below zero or below reserved quantity');
  }
  const now = new Date().toISOString();
  db.run('UPDATE stock_balances SET on_hand_qty = ?, version = version + 1, updated_at = ? WHERE id = ?', [
    nextOnHand, now, bal.id,
  ]);
  db.run(
    'UPDATE batches SET initial_qty = CASE WHEN ? > initial_qty THEN ? ELSE initial_qty END, remaining_qty = ? WHERE id = ?',
    [nextOnHand, nextOnHand, nextOnHand, adj.batch_id]
  );
  const item = db.get('SELECT unit_cost FROM items WHERE id = ?', [adj.item_id]);
  db.run(
    `INSERT INTO inventory_ledger (entry_uuid, item_id, warehouse_id, bin_id, batch_id, movement_type, qty_delta, reserved_delta, balance_after, unit_cost, reference_type, reference_id, idempotency_key, reason, actor_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 'stock_adjustment', ?, ?, ?, ?, ?)`,
    [
      crypto.randomUUID(), adj.item_id, adj.warehouse_id, adj.bin_id, adj.batch_id,
      adj.qty_delta >= 0 ? 'adjustment_in' : 'adjustment_out',
      adj.qty_delta, nextOnHand, item.unit_cost, adj.id, `adj-${adj.id}`,
      `${adj.reason_code}: ${adj.justification}`, req.user.id, now,
    ]
  );
}
