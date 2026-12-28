import crypto from 'node:crypto';
import { errors, parsePagination } from '../utils/http.mjs';
import { requireFields } from '../utils/units.mjs';
import { writeAudit } from '../middleware/auth.mjs';

export function createQualityService(db) {
  return {
    listInspections(query) {
      const { page, limit, offset } = parsePagination(query);
      const where = query.disposition ? 'WHERE qi.disposition = ?' : '';
      const params = query.disposition ? [query.disposition] : [];
      const total = db.get(`SELECT COUNT(*) AS cnt FROM quality_inspections qi ${where}`, params).cnt;
      const items = db.all(
        `SELECT qi.*, b.batch_code, b.quality_status AS batch_status, i.sku, i.name AS item_name, u.full_name AS inspector_name
         FROM quality_inspections qi
         JOIN batches b ON b.id = qi.batch_id
         JOIN items i ON i.id = qi.item_id
         JOIN users u ON u.id = qi.inspector_id
         ${where}
         ORDER BY qi.inspected_at DESC
         LIMIT ? OFFSET ?`,
        [...params, limit, offset]
      );
      return { items, pagination: { page, limit, total } };
    },

    async recordInspection(body, req) {
      requireFields(body, ['batchId', 'inspectionType', 'sampleSize', 'defectCount', 'disposition']);
      const sampleSize = Number(body.sampleSize);
      const defectCount = Number(body.defectCount);
      if (!Number.isInteger(sampleSize) || sampleSize <= 0) {
        throw errors.validation('sampleSize must be a positive integer');
      }
      if (!Number.isInteger(defectCount) || defectCount < 0 || defectCount > sampleSize) {
        throw errors.validation('defectCount must be an integer between 0 and sampleSize');
      }
      const allowedDispositions = ['passed', 'hold', 'quarantine', 'rejected'];
      if (!allowedDispositions.includes(body.disposition)) {
        throw errors.validation(`disposition must be one of: ${allowedDispositions.join(', ')}`);
      }

      return db.transaction(() => {
        const batch = db.get('SELECT * FROM batches WHERE id = ?', [body.batchId]);
        if (!batch) throw errors.notFound('Batch not found');

        const inspId = crypto.randomUUID();
        const inspNum = `QC-${new Date().getUTCFullYear()}-${String(crypto.randomInt(10000, 99999))}`;
        const now = new Date().toISOString();

        db.run(
          `INSERT INTO quality_inspections (id, inspection_number, batch_id, item_id, inspection_type, reference_type, reference_id, inspector_id, sample_size, defect_count, disposition, measurements_json, notes, inspected_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            inspId, inspNum, batch.id, batch.item_id, body.inspectionType,
            body.referenceType || 'batch', body.referenceId || null,
            req.user.id, sampleSize, defectCount, body.disposition,
            JSON.stringify(body.measurements || {}), String(body.notes || ''), now,
          ]
        );

        const nextQualityStatus = body.disposition === 'passed' ? 'released' : body.disposition;
        const prevStatus = batch.quality_status;
        db.run('UPDATE batches SET quality_status = ? WHERE id = ?', [nextQualityStatus, batch.id]);

        const bal = db.get('SELECT * FROM stock_balances WHERE batch_id = ? LIMIT 1', [batch.id]);
        if (bal) {
          const mv = body.disposition === 'passed' ? 'quality_release' : body.disposition === 'rejected' ? 'quality_reject' : 'quality_hold';
          db.run(
            `INSERT INTO inventory_ledger (entry_uuid, item_id, warehouse_id, bin_id, batch_id, movement_type, qty_delta, reserved_delta, balance_after, unit_cost, reference_type, reference_id, reason, actor_id, created_at)
             VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?, 'quality_inspection', ?, ?, ?, ?)`,
            [
              crypto.randomUUID(), batch.item_id, bal.warehouse_id, bal.bin_id, batch.id,
              mv, bal.on_hand_qty, batch.unit_cost, inspId, `QC ${inspNum}: ${prevStatus} -> ${nextQualityStatus}`, req.user.id, now,
            ]
          );
        }

        const inspection = db.get('SELECT * FROM quality_inspections WHERE id = ?', [inspId]);
        writeAudit(db, { req, action: `qc.${body.disposition}`, entityType: 'batch', entityId: batch.id, beforeState: { qualityStatus: prevStatus }, afterState: { qualityStatus: nextQualityStatus, inspectionNumber: inspNum } });
        return { inspection, batchId: batch.id, previousStatus: prevStatus, newStatus: nextQualityStatus };
      });
    },
  };
}
