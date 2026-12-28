import crypto from 'node:crypto';
import { errors, parsePagination, roundQty } from '../utils/http.mjs';
import { assertPositiveNumber, convertUnit, requireFields } from '../utils/units.mjs';
import { writeAudit } from '../middleware/auth.mjs';
import { metrics } from '../middleware/security.mjs';

export function createProductionService(db) {
  function calculateBomRequirements(bomId, plannedQty) {
    const bom = db.get(
      `SELECT b.*, i.sku AS finished_sku, i.name AS finished_name
       FROM boms b JOIN items i ON i.id = b.finished_item_id WHERE b.id = ?`,
      [bomId]
    );
    if (!bom) throw errors.notFound('BOM not found');
    const lines = db.all(
      `SELECT bl.*, i.sku, i.name AS item_name, i.base_uom
       FROM bom_lines bl JOIN items i ON i.id = bl.component_item_id
       WHERE bl.bom_id = ? ORDER BY bl.line_number`,
      [bomId]
    );
    const scale = Number(plannedQty) / Number(bom.output_qty);
    const requirements = lines.map((line) => {
      const rawPerScale = Number(line.qty_per_output) * scale;
      const withScrap = rawPerScale * (1 + Number(line.scrap_factor_pct) / 100);
      const baseQty = convertUnit(db, withScrap, line.uom, line.base_uom);
      return {
        componentItemId: line.component_item_id,
        sku: line.sku,
        itemName: line.item_name,
        bomUom: line.uom,
        baseUom: line.base_uom,
        scrapFactorPct: Number(line.scrap_factor_pct),
        netQtyInBomUom: roundQty(rawPerScale),
        grossQtyInBomUom: roundQty(withScrap),
        requiredBaseQty: roundQty(baseQty),
      };
    });
    return { bom, plannedQty: Number(plannedQty), requirements };
  }

  return {
    listWorkCenters() {
      return db.all('SELECT * FROM work_centers ORDER BY code');
    },

    activateBom(bomId, req) {
      const bom = db.get('SELECT * FROM boms WHERE id = ?', [bomId]);
      if (!bom) throw errors.notFound('BOM not found');
      if (bom.status === 'active') return bom;
      db.run("UPDATE boms SET status = 'superseded' WHERE bom_code = ? AND id <> ? AND status = 'active'", [bom.bom_code, bomId]);
      db.run("UPDATE boms SET status = 'active', approved_by = ? WHERE id = ?", [req.user.id, bomId]);
      const updated = db.get('SELECT * FROM boms WHERE id = ?', [bomId]);
      writeAudit(db, { req, action: 'bom.activate', entityType: 'bom', entityId: bomId, beforeState: bom, afterState: updated });
      return updated;
    },

    async cancelWorkOrder(woId, body, req) {
      return db.transaction(() => {
        const wo = db.get('SELECT * FROM work_orders WHERE id = ?', [woId]);
        if (!wo) throw errors.notFound('Work order not found');
        if (['completed', 'closed', 'cancelled'].includes(wo.status)) {
          throw errors.conflict(`Cannot cancel WO in status '${wo.status}'`);
        }
        const now = new Date().toISOString();
        const activeRes = db.all("SELECT * FROM material_reservations WHERE work_order_id = ? AND status = 'active'", [woId]);
        for (const res of activeRes) {
          const bal = db.get('SELECT * FROM stock_balances WHERE id = ?', [res.stock_balance_id]);
          const releaseQty = roundQty(res.reserved_qty - res.consumed_qty);
          const nextReserved = roundQty(Math.max(0, Number(bal.reserved_qty) - releaseQty));
          db.run('UPDATE stock_balances SET reserved_qty = ?, version = version + 1, updated_at = ? WHERE id = ?', [nextReserved, now, bal.id]);
          db.run("UPDATE material_reservations SET status = 'released' WHERE id = ?", [res.id]);
          db.run(
            `INSERT INTO inventory_ledger (entry_uuid, item_id, warehouse_id, bin_id, batch_id, movement_type, qty_delta, reserved_delta, balance_after, unit_cost, reference_type, reference_id, reason, actor_id, created_at)
             VALUES (?, ?, ?, ?, ?, 'reservation_release', 0, ?, ?, ?, 'work_order', ?, ?, ?, ?)`,
            [crypto.randomUUID(), res.item_id, bal.warehouse_id, bal.bin_id, res.batch_id, -releaseQty, bal.on_hand_qty, 0, wo.id, `Released on WO cancel: ${body?.reason || 'cancelled'}`, req.user.id, now]
          );
        }
        db.run("UPDATE work_orders SET status = 'cancelled', version = version + 1, updated_at = ? WHERE id = ?", [now, woId]);
        const updated = db.get('SELECT * FROM work_orders WHERE id = ?', [woId]);
        writeAudit(db, { req, action: 'wo.cancel', entityType: 'work_order', entityId: woId, beforeState: wo, afterState: { status: 'cancelled', releasedReservations: activeRes.length } });
        return { workOrder: updated, releasedReservations: activeRes.length };
      });
    },

    listDowntimeEvents() {
      return db.all(
        `SELECT de.*, wc.code AS work_center_code, wc.name AS work_center_name, u.full_name AS reported_by_name
         FROM downtime_events de
         JOIN work_centers wc ON wc.id = de.work_center_id
         JOIN users u ON u.id = de.reported_by
         ORDER BY de.started_at DESC LIMIT 100`
      );
    },

    recordDowntimeEvent(body, req) {
      requireFields(body, ['workCenterId', 'category', 'durationMinutes']);
      const allowed = ['mechanical', 'electrical', 'material_shortage', 'changeover', 'quality_hold', 'planned_pm'];
      if (!allowed.includes(body.category)) throw errors.validation(`Invalid category '${body.category}'`);
      const mins = Math.max(0, Number(body.durationMinutes));
      const now = new Date();
      const start = body.startedAt || new Date(now.getTime() - mins * 60_000).toISOString();
      const end = body.endedAt || now.toISOString();
      const id = crypto.randomUUID();
      db.run(
        `INSERT INTO downtime_events (id, work_center_id, category, started_at, ended_at, duration_minutes, root_cause, reported_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, body.workCenterId, body.category, start, end, mins, String(body.rootCause || ''), req.user.id]
      );
      const created = db.get('SELECT * FROM downtime_events WHERE id = ?', [id]);
      writeAudit(db, { req, action: 'downtime.create', entityType: 'downtime_event', entityId: id, afterState: created });
      return created;
    },

    listBoms() {
      const boms = db.all(
        `SELECT b.*, i.sku AS finished_sku, i.name AS finished_name
         FROM boms b JOIN items i ON i.id = b.finished_item_id ORDER BY b.bom_code, b.version DESC`
      );
      for (const b of boms) {
        b.lines = db.all(
          `SELECT bl.*, i.sku, i.name AS item_name, i.base_uom
           FROM bom_lines bl JOIN items i ON i.id = bl.component_item_id
           WHERE bl.bom_id = ? ORDER BY bl.line_number`,
          [b.id]
        );
      }
      return boms;
    },

    createBom(body, req) {
      requireFields(body, ['bomCode', 'finishedItemId', 'effectiveFrom', 'lines']);
      if (!Array.isArray(body.lines) || body.lines.length === 0) {
        throw errors.validation('BOM must contain at least one component line');
      }
      const fin = db.get('SELECT * FROM items WHERE id = ?', [body.finishedItemId]);
      if (!fin) throw errors.notFound('Finished item not found');

      // Guard against circular BOM (item referencing itself directly)
      for (const line of body.lines) {
        if (line.componentItemId === body.finishedItemId) {
          throw errors.validation('Circular BOM detected: finished item cannot reference itself');
        }
      }

      const maxVer = db.get('SELECT COALESCE(MAX(version), 0) AS v FROM boms WHERE bom_code = ?', [body.bomCode]).v;
      const version = maxVer + 1;
      const bomId = crypto.randomUUID();
      const now = new Date().toISOString();

      db.run(
        `INSERT INTO boms (id, bom_code, finished_item_id, version, status, output_qty, output_uom, effective_from, effective_to, notes, created_by, approved_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          bomId, String(body.bomCode).trim().toUpperCase(), fin.id, version,
          body.activate ? 'active' : 'draft',
          assertPositiveNumber(body.outputQty || 1, 'outputQty'),
          body.outputUom || fin.base_uom,
          body.effectiveFrom, body.effectiveTo || null, String(body.notes || ''),
          req.user.id, body.activate ? req.user.id : null, now,
        ]
      );
      if (body.activate) {
        db.run("UPDATE boms SET status = 'superseded' WHERE bom_code = ? AND id <> ? AND status = 'active'", [
          String(body.bomCode).trim().toUpperCase(), bomId,
        ]);
      }

      for (const [idx, line] of body.lines.entries()) {
        requireFields(line, ['componentItemId', 'qtyPerOutput', 'uom']);
        const comp = db.get('SELECT * FROM items WHERE id = ?', [line.componentItemId]);
        if (!comp) throw errors.notFound(`Component item not found: ${line.componentItemId}`);
        const qty = assertPositiveNumber(line.qtyPerOutput, `lines[${idx}].qtyPerOutput`);
        const scrap = Number(line.scrapFactorPct || 0);
        if (scrap < 0 || scrap >= 100) throw errors.validation('scrapFactorPct must be in [0, 100)');
        convertUnit(db, qty, line.uom, comp.base_uom);
        db.run(
          `INSERT INTO bom_lines (id, bom_id, line_number, component_item_id, qty_per_output, uom, scrap_factor_pct)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [crypto.randomUUID(), bomId, idx + 1, comp.id, qty, line.uom, scrap]
        );
      }
      const created = db.get('SELECT * FROM boms WHERE id = ?', [bomId]);
      created.lines = db.all('SELECT * FROM bom_lines WHERE bom_id = ? ORDER BY line_number', [bomId]);
      writeAudit(db, { req, action: 'bom.create', entityType: 'bom', entityId: bomId, afterState: created });
      return created;
    },

    calculateBomRequirements,

    validateBomForProduction(bomId, plannedQty) {
      const calc = calculateBomRequirements(bomId, plannedQty);
      if (calc.bom.status !== 'active') {
        throw errors.conflict(`BOM ${calc.bom.bom_code} v${calc.bom.version} is '${calc.bom.status}', not 'active'`);
      }
      const availability = calc.requirements.map((r) => {
        const row = db.get(
          `SELECT COALESCE(SUM(sb.on_hand_qty - sb.reserved_qty), 0) AS avail
           FROM stock_balances sb
           JOIN batches b ON b.id = sb.batch_id
           WHERE sb.item_id = ? AND b.quality_status = 'released'`,
          [r.componentItemId]
        );
        const available = roundQty(row.avail);
        const shortage = roundQty(Math.max(0, r.requiredBaseQty - available));
        return { ...r, availableReleasedQty: available, shortageQty: shortage, sufficient: shortage <= 0.0001 };
      });
      return {
        valid: availability.every((a) => a.sufficient),
        bom: calc.bom,
        plannedQty: calc.plannedQty,
        components: availability,
      };
    },

    listWorkOrders(query) {
      const { page, limit, offset } = parsePagination(query);
      const where = query.status ? 'WHERE wo.status = ?' : '';
      const params = query.status ? [query.status] : [];
      const total = db.get(`SELECT COUNT(*) AS cnt FROM work_orders wo ${where}`, params).cnt;
      const items = db.all(
        `SELECT wo.*, i.sku AS finished_sku, i.name AS finished_name, wc.code AS work_center_code, b.bom_code, b.version AS bom_version
         FROM work_orders wo
         JOIN items i ON i.id = wo.finished_item_id
         JOIN work_centers wc ON wc.id = wo.work_center_id
         JOIN boms b ON b.id = wo.bom_id
         ${where}
         ORDER BY wo.created_at DESC
         LIMIT ? OFFSET ?`,
        [...params, limit, offset]
      );
      return { items, pagination: { page, limit, total } };
    },

    createWorkOrder(body, req) {
      requireFields(body, ['finishedItemId', 'bomId', 'workCenterId', 'warehouseId', 'plannedQty', 'scheduledStart', 'scheduledEnd']);
      const qty = assertPositiveNumber(body.plannedQty, 'plannedQty');
      if (new Date(body.scheduledEnd) <= new Date(body.scheduledStart)) {
        throw errors.validation('scheduledEnd must be after scheduledStart');
      }
      const bom = db.get('SELECT * FROM boms WHERE id = ?', [body.bomId]);
      if (!bom) throw errors.notFound('BOM not found');
      if (bom.status !== 'active') throw errors.conflict(`Only active BOMs can be used (BOM status: ${bom.status})`);
      if (bom.finished_item_id !== body.finishedItemId) {
        throw errors.validation('BOM finished_item_id does not match work order finishedItemId');
      }
      const wc = db.get('SELECT * FROM work_centers WHERE id = ?', [body.workCenterId]);
      if (!wc) throw errors.notFound('Work center not found');

      const woId = crypto.randomUUID();
      const woNumber = body.woNumber || `WO-${new Date().getUTCFullYear()}-${String(crypto.randomInt(10000, 99999))}`;
      const now = new Date().toISOString();

      db.run(
        `INSERT INTO work_orders (id, wo_number, plant_id, work_center_id, warehouse_id, finished_item_id, bom_id, planned_qty, produced_qty, scrap_qty, status, priority, scheduled_start, scheduled_end, created_by, version, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 'planned', ?, ?, ?, ?, 1, ?, ?)`,
        [
          woId, woNumber, wc.plant_id, wc.id, body.warehouseId, body.finishedItemId, bom.id,
          qty, Number(body.priority || 3), body.scheduledStart, body.scheduledEnd, req.user.id, now, now,
        ]
      );
      const wo = db.get('SELECT * FROM work_orders WHERE id = ?', [woId]);
      writeAudit(db, { req, action: 'wo.create', entityType: 'work_order', entityId: woId, afterState: wo });
      return wo;
    },

    /**
     * CAPSTONE CRITICAL PATH: Atomic FIFO material reservation inside serialized transaction.
     * Multiple concurrent work orders competing for limited stock strictly serialize;
     * insufficient released stock rolls back cleanly with HTTP 409 CONFLICT (zero over-allocation).
     */
    async reserveMaterials(woId, req) {
      const idemKey = req.headers['idempotency-key'] || null;
      return db.transaction(() => {
        const wo = db.get('SELECT * FROM work_orders WHERE id = ?', [woId]);
        if (!wo) throw errors.notFound('Work order not found');
        if (wo.status === 'reserved' || wo.status === 'released') {
          const existing = db.all('SELECT * FROM material_reservations WHERE work_order_id = ?', [woId]);
          return { workOrder: wo, reservations: existing, idempotentReplay: true };
        }
        if (!['draft', 'planned'].includes(wo.status)) {
          throw errors.conflict(`Cannot reserve materials for WO in status '${wo.status}'`);
        }

        const calc = calculateBomRequirements(wo.bom_id, wo.planned_qty);
        const now = new Date().toISOString();
        const createdReservations = [];

        // Deterministic sort by componentItemId prevents deadlock across concurrent reservations
        const sortedReqs = [...calc.requirements].sort((a, b) => a.componentItemId.localeCompare(b.componentItemId));

        for (const r of sortedReqs) {
          let remainingToReserve = r.requiredBaseQty;
          // Select ONLY quality-'released' batches ordered FIFO by received_at, then deterministic id
          const balances = db.all(
            `SELECT sb.*, b.batch_code, b.received_at, b.unit_cost
             FROM stock_balances sb
             JOIN batches b ON b.id = sb.batch_id
             WHERE sb.item_id = ? AND b.quality_status = 'released' AND (sb.on_hand_qty - sb.reserved_qty) > 0.0001
             ORDER BY b.received_at ASC, sb.id ASC`,
            [r.componentItemId]
          );

          for (const bal of balances) {
            if (remainingToReserve <= 0.0001) break;
            const avail = roundQty(Number(bal.on_hand_qty) - Number(bal.reserved_qty));
            const alloc = roundQty(Math.min(avail, remainingToReserve));
            const newReserved = roundQty(Number(bal.reserved_qty) + alloc);
            const resId = crypto.randomUUID();

            db.run('UPDATE stock_balances SET reserved_qty = ?, version = version + 1, updated_at = ? WHERE id = ?', [
              newReserved, now, bal.id,
            ]);
            db.run(
              `INSERT INTO material_reservations (id, work_order_id, item_id, stock_balance_id, batch_id, reserved_qty, consumed_qty, status, idempotency_key, created_by, created_at)
               VALUES (?, ?, ?, ?, ?, ?, 0, 'active', ?, ?, ?)`,
              [resId, wo.id, r.componentItemId, bal.id, bal.batch_id, alloc, idemKey ? `${idemKey}-${resId}` : null, req.user.id, now]
            );
            db.run(
              `INSERT INTO inventory_ledger (entry_uuid, item_id, warehouse_id, bin_id, batch_id, movement_type, qty_delta, reserved_delta, balance_after, unit_cost, reference_type, reference_id, reason, actor_id, created_at)
               VALUES (?, ?, ?, ?, ?, 'reservation_hold', 0, ?, ?, ?, 'work_order', ?, ?, ?, ?)`,
              [
                crypto.randomUUID(), r.componentItemId, bal.warehouse_id, bal.bin_id, bal.batch_id,
                alloc, bal.on_hand_qty, bal.unit_cost, wo.id, `Reserved for ${wo.wo_number}`, req.user.id, now,
              ]
            );
            createdReservations.push({ id: resId, itemId: r.componentItemId, sku: r.sku, batchId: bal.batch_id, batchCode: bal.batch_code, reservedQty: alloc });
            remainingToReserve = roundQty(remainingToReserve - alloc);
          }

          if (remainingToReserve > 0.0001) {
            metrics.reservationConflicts += 1;
            throw errors.conflict(
              `Insufficient released stock for ${r.sku} (${r.itemName}): short by ${remainingToReserve} ${r.baseUom}`,
              { itemId: r.componentItemId, sku: r.sku, required: r.requiredBaseQty, shortage: remainingToReserve, uom: r.baseUom }
            );
          }
        }

        db.run("UPDATE work_orders SET status = 'reserved', version = version + 1, updated_at = ? WHERE id = ?", [now, wo.id]);
        const updatedWo = db.get('SELECT * FROM work_orders WHERE id = ?', [wo.id]);
        writeAudit(db, { req, action: 'wo.reserve', entityType: 'work_order', entityId: wo.id, afterState: { status: 'reserved', reservations: createdReservations } });
        return { workOrder: updatedWo, reservations: createdReservations, idempotentReplay: false };
      });
    },

    releaseWorkOrder(woId, req) {
      const wo = db.get('SELECT * FROM work_orders WHERE id = ?', [woId]);
      if (!wo) throw errors.notFound('Work order not found');
      if (wo.status !== 'reserved') {
        throw errors.conflict(`Work order must be 'reserved' before release (current: '${wo.status}')`);
      }
      const now = new Date().toISOString();
      db.run("UPDATE work_orders SET status = 'released', actual_start = ?, version = version + 1, updated_at = ? WHERE id = ?", [now, now, woId]);
      const updated = db.get('SELECT * FROM work_orders WHERE id = ?', [woId]);
      writeAudit(db, { req, action: 'wo.release', entityType: 'work_order', entityId: woId, beforeState: wo, afterState: updated });
      return updated;
    },

    /**
     * Consumes reserved raw materials, records finished-good output batch,
     * writes batch_genealogy traceability links, and places FG batch in `pending` QC state.
     */
    async completeWorkOrder(woId, body, req) {
      const producedQty = assertPositiveNumber(body.producedQty, 'producedQty');
      const scrapQty = Math.max(0, Number(body.scrapQty || 0));
      const targetBinId = body.targetBinId;
      requireFields({ targetBinId }, ['targetBinId']);

      return db.transaction(() => {
        const wo = db.get('SELECT * FROM work_orders WHERE id = ?', [woId]);
        if (!wo) throw errors.notFound('Work order not found');
        if (!['released', 'in_progress'].includes(wo.status)) {
          throw errors.conflict(`Work order must be 'released' or 'in_progress' to complete (current: '${wo.status}')`);
        }
        const bin = db.get('SELECT * FROM storage_bins WHERE id = ?', [targetBinId]);
        if (!bin) throw errors.notFound('Target finished goods bin not found');
        const fgItem = db.get('SELECT * FROM items WHERE id = ?', [wo.finished_item_id]);
        const reservations = db.all("SELECT * FROM material_reservations WHERE work_order_id = ? AND status = 'active'", [woId]);
        if (reservations.length === 0) {
          throw errors.conflict('No active material reservations found for this work order');
        }

        const now = new Date().toISOString();
        const fgBatchId = crypto.randomUUID();
        const fgBatchCode = body.outputBatchCode || `FG-${wo.wo_number}-${crypto.randomInt(100, 999)}`;

        // Calculate FG unit cost from consumed materials
        let totalMaterialCost = 0;
        const consumedLinks = [];
        for (const res of reservations) {
          const bal = db.get('SELECT * FROM stock_balances WHERE id = ?', [res.stock_balance_id]);
          const batch = db.get('SELECT * FROM batches WHERE id = ?', [res.batch_id]);
          const consumeQty = roundQty(res.reserved_qty - res.consumed_qty);
          const nextOnHand = roundQty(Number(bal.on_hand_qty) - consumeQty);
          const nextReserved = roundQty(Math.max(0, Number(bal.reserved_qty) - consumeQty));
          if (nextOnHand < -0.0001) throw errors.conflict(`Insufficient on-hand stock in batch ${batch.batch_code}`);

          db.run('UPDATE stock_balances SET on_hand_qty = ?, reserved_qty = ?, version = version + 1, updated_at = ? WHERE id = ?', [
            Math.max(0, nextOnHand), nextReserved, now, bal.id,
          ]);
          db.run('UPDATE batches SET remaining_qty = ? WHERE id = ?', [Math.max(0, nextOnHand), batch.id]);
          db.run("UPDATE material_reservations SET consumed_qty = reserved_qty, status = 'consumed' WHERE id = ?", [res.id]);
          db.run(
            `INSERT INTO inventory_ledger (entry_uuid, item_id, warehouse_id, bin_id, batch_id, movement_type, qty_delta, reserved_delta, balance_after, unit_cost, reference_type, reference_id, reason, actor_id, created_at)
             VALUES (?, ?, ?, ?, ?, 'production_issue', ?, ?, ?, ?, 'work_order', ?, ?, ?, ?)`,
            [
              crypto.randomUUID(), res.item_id, bal.warehouse_id, bal.bin_id, res.batch_id,
              -consumeQty, -consumeQty, Math.max(0, nextOnHand), batch.unit_cost, wo.id,
              `Consumed by ${wo.wo_number}`, req.user.id, now,
            ]
          );
          totalMaterialCost += consumeQty * Number(batch.unit_cost);
          consumedLinks.push({ parentBatchId: res.batch_id, consumedQty: consumeQty });
        }

        const fgUnitCost = roundQty(totalMaterialCost / producedQty);
        // Finished goods enter 'pending' quality status until QC inspector releases them
        db.run(
          `INSERT INTO batches (id, batch_code, item_id, source_type, source_ref_id, warehouse_id, bin_id, initial_qty, remaining_qty, uom, unit_cost, quality_status, received_at, created_at)
           VALUES (?, ?, ?, 'production_output', ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
          [fgBatchId, fgBatchCode, fgItem.id, wo.id, bin.warehouse_id, bin.id, producedQty, producedQty, fgItem.base_uom, fgUnitCost, now, now]
        );
        db.run(
          `INSERT INTO stock_balances (id, item_id, warehouse_id, bin_id, batch_id, on_hand_qty, reserved_qty, version, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 0, 1, ?)`,
          [crypto.randomUUID(), fgItem.id, bin.warehouse_id, bin.id, fgBatchId, producedQty, now]
        );
        db.run(
          `INSERT INTO inventory_ledger (entry_uuid, item_id, warehouse_id, bin_id, batch_id, movement_type, qty_delta, reserved_delta, balance_after, unit_cost, reference_type, reference_id, reason, actor_id, created_at)
           VALUES (?, ?, ?, ?, ?, 'production_output', ?, 0, ?, ?, 'work_order', ?, ?, ?, ?)`,
          [
            crypto.randomUUID(), fgItem.id, bin.warehouse_id, bin.id, fgBatchId,
            producedQty, producedQty, fgUnitCost, wo.id, `Production output from ${wo.wo_number}`, req.user.id, now,
          ]
        );

        // Record full batch genealogy (forward & backward traceability)
        for (const link of consumedLinks) {
          db.run(
            `INSERT INTO batch_genealogy (id, parent_batch_id, child_batch_id, work_order_id, consumed_qty, created_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [crypto.randomUUID(), link.parentBatchId, fgBatchId, wo.id, link.consumedQty, now]
          );
        }

        db.run(
          `UPDATE work_orders SET status = 'completed', produced_qty = ?, scrap_qty = ?, actual_end = ?, output_batch_id = ?, version = version + 1, updated_at = ? WHERE id = ?`,
          [producedQty, scrapQty, now, fgBatchId, now, wo.id]
        );

        const updatedWo = db.get('SELECT * FROM work_orders WHERE id = ?', [wo.id]);
        const outputBatch = db.get('SELECT * FROM batches WHERE id = ?', [fgBatchId]);
        writeAudit(db, { req, action: 'wo.complete', entityType: 'work_order', entityId: wo.id, afterState: { wo: updatedWo, outputBatch } });
        return { workOrder: updatedWo, outputBatch, genealogyLinks: consumedLinks.length };
      });
    },
  };
}
