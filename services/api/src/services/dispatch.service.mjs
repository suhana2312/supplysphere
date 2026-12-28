import crypto from 'node:crypto';
import { errors, parsePagination, roundQty } from '../utils/http.mjs';
import { assertPositiveNumber, requireFields } from '../utils/units.mjs';
import { assertWarehouseAccess, writeAudit } from '../middleware/auth.mjs';

export function createDispatchService(db) {
  return {
    async updateDispatchStatus(dispatchId, body, req) {
      const nextStatus = String(body?.status || '').trim();
      const ALLOWED = {
        draft: ['ready', 'cancelled'],
        ready: ['shipped', 'cancelled'],
        shipped: ['delivered'],
      };
      return db.transaction(() => {
        const dsp = db.get('SELECT * FROM dispatches WHERE id = ?', [dispatchId]);
        if (!dsp) throw errors.notFound('Dispatch not found');
        if (!ALLOWED[dsp.status] || !ALLOWED[dsp.status].includes(nextStatus)) {
          throw errors.conflict(`Invalid dispatch state transition '${dsp.status}' -> '${nextStatus}'`);
        }
        assertWarehouseAccess(req.user, dsp.warehouse_id, 'operate');
        const now = new Date().toISOString();
        let tracking = dsp.tracking_number;

        if (nextStatus === 'shipped' && dsp.status !== 'shipped') {
          const lines = db.all('SELECT * FROM dispatch_lines WHERE dispatch_id = ?', [dispatchId]);
          for (const line of lines) {
            const batch = db.get('SELECT * FROM batches WHERE id = ?', [line.batch_id]);
            if (!batch || batch.quality_status !== 'released') {
              throw errors.conflict(`Quality gate blocked shipment: batch ${batch?.batch_code} is '${batch?.quality_status}'`);
            }
            const bal = db.get('SELECT * FROM stock_balances WHERE batch_id = ? LIMIT 1', [line.batch_id]);
            if (!bal || roundQty(bal.on_hand_qty - bal.reserved_qty) < line.qty - 0.0001) {
              throw errors.conflict(`Insufficient available stock for batch ${batch.batch_code}`);
            }
            const nextOnHand = roundQty(bal.on_hand_qty - line.qty);
            db.run('UPDATE stock_balances SET on_hand_qty = ?, version = version + 1, updated_at = ? WHERE id = ?', [nextOnHand, now, bal.id]);
            db.run('UPDATE batches SET remaining_qty = ? WHERE id = ?', [nextOnHand, batch.id]);
            db.run(
              `INSERT INTO inventory_ledger (entry_uuid, item_id, warehouse_id, bin_id, batch_id, movement_type, qty_delta, reserved_delta, balance_after, unit_cost, reference_type, reference_id, reason, actor_id, created_at)
               VALUES (?, ?, ?, ?, ?, 'dispatch_out', ?, 0, ?, ?, 'dispatch', ?, ?, ?, ?)`,
              [crypto.randomUUID(), batch.item_id, bal.warehouse_id, bal.bin_id, batch.id, -line.qty, nextOnHand, batch.unit_cost, dispatchId, `Dispatched ${dsp.dispatch_number}`, req.user.id, now]
            );
          }
          tracking = tracking || body.trackingNumber || `TRK-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
          db.run("UPDATE dispatches SET status = 'shipped', tracking_number = ?, shipped_at = ? WHERE id = ?", [tracking, now, dispatchId]);
        } else if (nextStatus === 'delivered') {
          db.run("UPDATE dispatches SET status = 'delivered', delivered_at = ? WHERE id = ?", [now, dispatchId]);
        } else {
          db.run('UPDATE dispatches SET status = ? WHERE id = ?', [nextStatus, dispatchId]);
        }
        const updated = db.get('SELECT * FROM dispatches WHERE id = ?', [dispatchId]);
        updated.lines = db.all('SELECT * FROM dispatch_lines WHERE dispatch_id = ?', [dispatchId]);
        writeAudit(db, { req, action: `dispatch.${nextStatus}`, entityType: 'dispatch', entityId: dispatchId, beforeState: { status: dsp.status }, afterState: { status: nextStatus, tracking } });
        return updated;
      });
    },

    listDispatches(query) {
      const { page, limit, offset } = parsePagination(query);
      const where = query.status ? 'WHERE d.status = ?' : '';
      const params = query.status ? [query.status] : [];
      const total = db.get(`SELECT COUNT(*) AS cnt FROM dispatches d ${where}`, params).cnt;
      const items = db.all(
        `SELECT d.*, w.code AS warehouse_code FROM dispatches d
         JOIN warehouses w ON w.id = d.warehouse_id
         ${where} ORDER BY d.created_at DESC LIMIT ? OFFSET ?`,
        [...params, limit, offset]
      );
      for (const d of items) {
        d.lines = db.all(
          `SELECT dl.*, i.sku, i.name AS item_name, b.batch_code, b.quality_status
           FROM dispatch_lines dl
           JOIN items i ON i.id = dl.item_id
           JOIN batches b ON b.id = dl.batch_id
           WHERE dl.dispatch_id = ?`,
          [d.id]
        );
      }
      return { items, pagination: { page, limit, total } };
    },

    /**
     * Creates and optionally dispatches finished goods.
     * STRICT QUALITY GATE: Blocks dispatching any batch whose quality_status !== 'released'.
     */
    async createDispatch(body, req) {
      requireFields(body, ['customerName', 'destination', 'warehouseId', 'lines']);
      if (!Array.isArray(body.lines) || body.lines.length === 0) {
        throw errors.validation('Dispatch must include at least one line');
      }
      assertWarehouseAccess(req.user, body.warehouseId, 'operate');
      const idemKey = req.headers['idempotency-key'] || body.idempotencyKey || null;

      return db.transaction(() => {
        if (idemKey) {
          const dup = db.get('SELECT * FROM dispatches WHERE idempotency_key = ?', [idemKey]);
          if (dup) {
            dup.lines = db.all('SELECT * FROM dispatch_lines WHERE dispatch_id = ?', [dup.id]);
            return { dispatch: dup, idempotentReplay: true };
          }
        }

        const dispatchId = crypto.randomUUID();
        const dispatchNumber = `DSP-${new Date().getUTCFullYear()}-${String(crypto.randomInt(10000, 99999))}`;
        const now = new Date().toISOString();

        // Validate every line before writing
        const validated = body.lines.map((line, idx) => {
          requireFields(line, ['batchId', 'qty']);
          const qty = assertPositiveNumber(line.qty, `lines[${idx}].qty`);
          const batch = db.get('SELECT * FROM batches WHERE id = ?', [line.batchId]);
          if (!batch) throw errors.notFound(`Batch not found: ${line.batchId}`);
          if (batch.quality_status !== 'released') {
            throw errors.conflict(
              `Quality gate blocked dispatch: batch ${batch.batch_code} is '${batch.quality_status}' (must be 'released')`
            );
          }
          const bal = db.get('SELECT * FROM stock_balances WHERE batch_id = ? LIMIT 1', [batch.id]);
          const avail = bal ? roundQty(bal.on_hand_qty - bal.reserved_qty) : 0;
          if (!bal || avail < qty - 0.0001) {
            throw errors.conflict(`Insufficient available stock for batch ${batch.batch_code} (available=${avail}, requested=${qty})`);
          }
          return { batch, bal, qty };
        });

        const shipNow = body.shipImmediately !== false;
        const trackingNumber = shipNow ? `TRK-${crypto.randomBytes(5).toString('hex').toUpperCase()}` : null;

        db.run(
          `INSERT INTO dispatches (id, dispatch_number, customer_name, destination, warehouse_id, carrier_code, tracking_number, status, created_by, shipped_at, idempotency_key, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            dispatchId, dispatchNumber, body.customerName, body.destination, body.warehouseId,
            body.carrierCode || 'MOCK_CARRIER', trackingNumber,
            shipNow ? 'shipped' : 'ready', req.user.id, shipNow ? now : null, idemKey, now,
          ]
        );

        for (const v of validated) {
          db.run(
            `INSERT INTO dispatch_lines (id, dispatch_id, item_id, batch_id, bin_id, qty, uom)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [crypto.randomUUID(), dispatchId, v.batch.item_id, v.batch.id, v.bal.bin_id, v.qty, v.batch.uom]
          );
          if (shipNow) {
            const nextOnHand = roundQty(v.bal.on_hand_qty - v.qty);
            db.run('UPDATE stock_balances SET on_hand_qty = ?, version = version + 1, updated_at = ? WHERE id = ?', [
              nextOnHand, now, v.bal.id,
            ]);
            db.run('UPDATE batches SET remaining_qty = ? WHERE id = ?', [nextOnHand, v.batch.id]);
            db.run(
              `INSERT INTO inventory_ledger (entry_uuid, item_id, warehouse_id, bin_id, batch_id, movement_type, qty_delta, reserved_delta, balance_after, unit_cost, reference_type, reference_id, reason, actor_id, created_at)
               VALUES (?, ?, ?, ?, ?, 'dispatch_out', ?, 0, ?, ?, 'dispatch', ?, ?, ?, ?)`,
              [
                crypto.randomUUID(), v.batch.item_id, v.bal.warehouse_id, v.bal.bin_id, v.batch.id,
                -v.qty, nextOnHand, v.batch.unit_cost, dispatchId, `Dispatched ${dispatchNumber} to ${body.customerName}`, req.user.id, now,
              ]
            );
          }
        }

        const created = db.get('SELECT * FROM dispatches WHERE id = ?', [dispatchId]);
        created.lines = db.all('SELECT * FROM dispatch_lines WHERE dispatch_id = ?', [dispatchId]);
        writeAudit(db, { req, action: shipNow ? 'dispatch.ship' : 'dispatch.ready', entityType: 'dispatch', entityId: dispatchId, afterState: created });
        return { dispatch: created, idempotentReplay: false };
      });
    },
  };
}
