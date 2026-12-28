import crypto from 'node:crypto';
import { errors, parsePagination, roundMoney, roundQty } from '../utils/http.mjs';
import { assertPositiveNumber, convertUnit, requireFields } from '../utils/units.mjs';
import { assertWarehouseAccess, writeAudit } from '../middleware/auth.mjs';
import { metrics } from '../middleware/security.mjs';

export function createProcurementService(db) {
  return {
    listSuppliers(query, user) {
      const { page, limit, offset } = parsePagination(query);
      if (user.role_code === 'supplier') {
        const row = db.get('SELECT * FROM suppliers WHERE id = ?', [user.supplier_id]);
        return { items: row ? [row] : [], pagination: { page: 1, limit, total: row ? 1 : 0 } };
      }
      const clauses = [];
      const params = [];
      if (query.status) { clauses.push('status = ?'); params.push(query.status); }
      if (query.search) {
        clauses.push('(lower(name) LIKE ? OR lower(code) LIKE ? OR lower(contact_email) LIKE ?)');
        const q = `%${String(query.search).trim().toLowerCase()}%`;
        params.push(q, q, q);
      }
      const sortMap = { name: 'name', code: 'code', rating: 'rating', lead_time: 'lead_time_days', created_at: 'created_at' };
      const sortCol = sortMap[query.sortBy] || 'created_at';
      const sortDir = query.sortDir === 'asc' ? 'ASC' : 'DESC';
      const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
      const total = db.get(`SELECT COUNT(*) AS cnt FROM suppliers ${where}`, params).cnt;
      const items = db.all(
        `SELECT * FROM suppliers ${where} ORDER BY ${sortCol} ${sortDir} LIMIT ? OFFSET ?`,
        [...params, limit, offset]
      );
      return { items, pagination: { page, limit, total } };
    },

    updateSupplier(supplierId, body, req) {
      const existing = db.get('SELECT * FROM suppliers WHERE id = ?', [supplierId]);
      if (!existing) throw errors.notFound('Supplier not found');
      const now = new Date().toISOString();
      const allowedStatus = ['active', 'onboarding', 'on_hold', 'inactive'];
      const status = body.status || existing.status;
      if (!allowedStatus.includes(status)) throw errors.validation(`Invalid supplier status '${status}'`);
      const rating = body.rating !== undefined ? Number(body.rating) : existing.rating;
      if (!Number.isFinite(rating) || rating < 0 || rating > 5) throw errors.validation('rating must be between 0 and 5');
      db.run(
        `UPDATE suppliers SET name = ?, contact_email = ?, contact_phone = ?, country = ?, payment_terms = ?, lead_time_days = ?, status = ?, rating = ?, updated_at = ?
         WHERE id = ?`,
        [
          body.name !== undefined ? String(body.name).trim() : existing.name,
          body.contactEmail !== undefined ? String(body.contactEmail).trim().toLowerCase() : existing.contact_email,
          body.contactPhone !== undefined ? String(body.contactPhone) : existing.contact_phone,
          body.country !== undefined ? String(body.country) : existing.country,
          body.paymentTerms !== undefined ? String(body.paymentTerms) : existing.payment_terms,
          body.leadTimeDays !== undefined ? Math.max(0, Number(body.leadTimeDays)) : existing.lead_time_days,
          status,
          rating,
          now,
          supplierId,
        ]
      );
      const updated = db.get('SELECT * FROM suppliers WHERE id = ?', [supplierId]);
      writeAudit(db, { req, action: 'supplier.update', entityType: 'supplier', entityId: supplierId, beforeState: existing, afterState: updated });
      return updated;
    },

    getSupplierHistory(supplierId, user) {
      if (user.role_code === 'supplier' && user.supplier_id !== supplierId) {
        throw errors.forbidden('Suppliers may only view their own purchase history');
      }
      const supplier = db.get('SELECT * FROM suppliers WHERE id = ?', [supplierId]);
      if (!supplier) throw errors.notFound('Supplier not found');
      const orders = db.all(
        'SELECT id, po_number, status, total_amount, expected_date, created_at FROM purchase_orders WHERE supplier_id = ? ORDER BY created_at DESC LIMIT 50',
        [supplierId]
      );
      const receipts = db.all(
        `SELECT gr.grn_number, gr.received_at, gr.supplier_delivery_ref, po.po_number,
                COALESCE((SELECT SUM(base_qty) FROM goods_receipt_lines WHERE grn_id = gr.id), 0) AS total_base_qty
         FROM goods_receipts gr JOIN purchase_orders po ON po.id = gr.po_id
         WHERE po.supplier_id = ? ORDER BY gr.received_at DESC LIMIT 50`,
        [supplierId]
      );
      const totalSpend = db.get(
        "SELECT COALESCE(SUM(total_amount), 0) AS total FROM purchase_orders WHERE supplier_id = ? AND status NOT IN ('cancelled', 'draft')",
        [supplierId]
      ).total;
      return { supplier, totalSpendUsd: roundMoney(totalSpend), purchaseOrderCount: orders.length, orders, receipts };
    },

    createSupplier(body, req) {
      requireFields(body, ['code', 'name', 'contactEmail']);
      const now = new Date().toISOString();
      const id = crypto.randomUUID();
      db.run(
        `INSERT INTO suppliers (id, code, name, contact_email, contact_phone, country, payment_terms, lead_time_days, status, rating, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          String(body.code).trim().toUpperCase(),
          String(body.name).trim(),
          String(body.contactEmail).trim().toLowerCase(),
          String(body.contactPhone || ''),
          String(body.country || 'US'),
          String(body.paymentTerms || 'NET30'),
          Math.max(0, Number(body.leadTimeDays ?? 7)),
          body.status || 'active',
          Number(body.rating ?? 4.0),
          now,
          now,
        ]
      );
      const created = db.get('SELECT * FROM suppliers WHERE id = ?', [id]);
      writeAudit(db, { req, action: 'supplier.create', entityType: 'supplier', entityId: id, afterState: created });
      return created;
    },

    listPurchaseOrders(query, user) {
      const { page, limit, offset } = parsePagination(query);
      const clauses = [];
      const params = [];
      // Supplier portal scoping: strictly own supplier_id only
      if (user.role_code === 'supplier') {
        clauses.push('po.supplier_id = ?');
        params.push(user.supplier_id);
      } else if (query.supplierId) {
        clauses.push('po.supplier_id = ?');
        params.push(query.supplierId);
      }
      if (query.status) {
        clauses.push('po.status = ?');
        params.push(query.status);
      }
      if (query.search) {
        clauses.push('(lower(po.po_number) LIKE ? OR lower(s.name) LIKE ?)');
        const q = `%${String(query.search).trim().toLowerCase()}%`;
        params.push(q, q);
      }
      const sortMap = { po_number: 'po.po_number', amount: 'po.total_amount', expected_date: 'po.expected_date', status: 'po.status', created_at: 'po.created_at' };
      const sortCol = sortMap[query.sortBy] || 'po.created_at';
      const sortDir = query.sortDir === 'asc' ? 'ASC' : 'DESC';
      const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
      const total = db.get(`SELECT COUNT(*) AS cnt FROM purchase_orders po JOIN suppliers s ON s.id = po.supplier_id ${where}`, params).cnt;
      const items = db.all(
        `SELECT po.*, s.name AS supplier_name, s.code AS supplier_code
         FROM purchase_orders po
         JOIN suppliers s ON s.id = po.supplier_id
         ${where}
         ORDER BY ${sortCol} ${sortDir}
         LIMIT ? OFFSET ?`,
        [...params, limit, offset]
      );
      for (const po of items) {
        po.lines = db.all(
          `SELECT pol.*, i.sku, i.name AS item_name
           FROM purchase_order_lines pol
           JOIN items i ON i.id = pol.item_id
           WHERE pol.po_id = ? ORDER BY pol.line_number`,
          [po.id]
        );
      }
      return { items, pagination: { page, limit, total } };
    },

    getPurchaseOrder(poId, user) {
      const po = db.get(
        `SELECT po.*, s.name AS supplier_name FROM purchase_orders po
         JOIN suppliers s ON s.id = po.supplier_id WHERE po.id = ?`,
        [poId]
      );
      if (!po) throw errors.notFound('Purchase order not found');
      if (user.role_code === 'supplier' && po.supplier_id !== user.supplier_id) {
        throw errors.forbidden('Suppliers may only access their own purchase orders');
      }
      po.lines = db.all(
        `SELECT pol.*, i.sku, i.name AS item_name, i.base_uom
         FROM purchase_order_lines pol JOIN items i ON i.id = pol.item_id
         WHERE pol.po_id = ? ORDER BY pol.line_number`,
        [po.id]
      );
      return po;
    },

    async createPurchaseOrder(body, req) {
      requireFields(body, ['supplierId', 'warehouseId', 'expectedDate', 'lines']);
      if (!Array.isArray(body.lines) || body.lines.length === 0) {
        throw errors.validation('Purchase order must contain at least one line');
      }
      const idemKey = req.headers['idempotency-key'] || body.idempotencyKey || null;
      return db.transaction(() => {
        if (idemKey) {
          const existing = db.get('SELECT * FROM purchase_orders WHERE idempotency_key = ?', [idemKey]);
          if (existing) {
            existing.lines = db.all('SELECT * FROM purchase_order_lines WHERE po_id = ? ORDER BY line_number', [existing.id]);
            return { po: existing, idempotentReplay: true };
          }
        }
        const supplier = db.get('SELECT * FROM suppliers WHERE id = ?', [body.supplierId]);
        if (!supplier || supplier.status === 'on_hold' || supplier.status === 'inactive') {
          throw errors.conflict('Supplier is not active for new purchase orders');
        }
        const wh = db.get('SELECT * FROM warehouses WHERE id = ?', [body.warehouseId]);
        if (!wh) throw errors.notFound('Target warehouse not found');

        let total = 0;
        const validatedLines = body.lines.map((line, idx) => {
          requireFields(line, ['itemId', 'orderedQty', 'uom', 'unitPrice']);
          const item = db.get('SELECT * FROM items WHERE id = ?', [line.itemId]);
          if (!item) throw errors.notFound(`Item not found: ${line.itemId}`);
          const qty = assertPositiveNumber(line.orderedQty, `lines[${idx}].orderedQty`);
          const price = Number(line.unitPrice);
          if (!Number.isFinite(price) || price < 0) throw errors.validation(`lines[${idx}].unitPrice must be >= 0`);
          // Verify UOM conversion exists
          convertUnit(db, qty, line.uom, item.base_uom);
          total += qty * price;
          return { lineNumber: idx + 1, itemId: item.id, orderedQty: qty, uom: line.uom, unitPrice: price };
        });

        total = roundMoney(total);
        const poId = crypto.randomUUID();
        const poNumber = body.poNumber || `PO-${new Date().getUTCFullYear()}-${String(crypto.randomInt(10000, 99999))}`;
        const now = new Date().toISOString();
        const initialStatus = total <= req.user.po_approval_limit && body.autoApprove ? 'approved' : 'pending_approval';

        db.run(
          `INSERT INTO purchase_orders (id, po_number, supplier_id, plant_id, warehouse_id, status, currency, total_amount, expected_date, notes, created_by, approved_by, approved_at, idempotency_key, version, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
          [
            poId, poNumber, supplier.id, wh.plant_id, wh.id, initialStatus, body.currency || 'USD',
            total, body.expectedDate, String(body.notes || ''), req.user.id,
            initialStatus === 'approved' ? req.user.id : null,
            initialStatus === 'approved' ? now : null,
            idemKey, now, now,
          ]
        );
        for (const l of validatedLines) {
          db.run(
            `INSERT INTO purchase_order_lines (id, po_id, line_number, item_id, ordered_qty, received_qty, uom, unit_price)
             VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
            [crypto.randomUUID(), poId, l.lineNumber, l.itemId, l.orderedQty, l.uom, l.unitPrice]
          );
        }
        const po = db.get('SELECT * FROM purchase_orders WHERE id = ?', [poId]);
        po.lines = db.all('SELECT * FROM purchase_order_lines WHERE po_id = ? ORDER BY line_number', [poId]);
        writeAudit(db, { req, action: 'po.create', entityType: 'purchase_order', entityId: poId, afterState: po });
        return { po, idempotentReplay: false };
      });
    },

    approvePurchaseOrder(poId, req) {
      const po = db.get('SELECT * FROM purchase_orders WHERE id = ?', [poId]);
      if (!po) throw errors.notFound('Purchase order not found');
      if (!['draft', 'pending_approval'].includes(po.status)) {
        throw errors.conflict(`Cannot approve PO in status '${po.status}'`);
      }
      // Enforce role approval limit server-side!
      if (Number(po.total_amount) > Number(req.user.po_approval_limit)) {
        throw errors.forbidden(
          `PO total (${po.total_amount}) exceeds role '${req.user.role_code}' approval limit (${req.user.po_approval_limit})`
        );
      }
      const now = new Date().toISOString();
      db.run(
        `UPDATE purchase_orders SET status = 'approved', approved_by = ?, approved_at = ?, version = version + 1, updated_at = ?
         WHERE id = ?`,
        [req.user.id, now, now, poId]
      );
      const updated = db.get('SELECT * FROM purchase_orders WHERE id = ?', [poId]);
      writeAudit(db, { req, action: 'po.approve', entityType: 'purchase_order', entityId: poId, beforeState: po, afterState: updated });
      return updated;
    },

    async updatePurchaseOrder(poId, body, req) {
      return db.transaction(() => {
        const po = db.get('SELECT * FROM purchase_orders WHERE id = ?', [poId]);
        if (!po) throw errors.notFound('Purchase order not found');
        if (!['draft', 'pending_approval'].includes(po.status)) {
          throw errors.conflict(`Only draft or pending_approval POs can be edited (current: '${po.status}')`);
        }
        const now = new Date().toISOString();
        let total = po.total_amount;
        if (Array.isArray(body.lines) && body.lines.length > 0) {
          db.run('DELETE FROM purchase_order_lines WHERE po_id = ?', [poId]);
          total = 0;
          body.lines.forEach((line, idx) => {
            requireFields(line, ['itemId', 'orderedQty', 'uom', 'unitPrice']);
            const item = db.get('SELECT * FROM items WHERE id = ?', [line.itemId]);
            if (!item) throw errors.notFound(`Item not found: ${line.itemId}`);
            const qty = assertPositiveNumber(line.orderedQty, `lines[${idx}].orderedQty`);
            const price = Number(line.unitPrice);
            if (!Number.isFinite(price) || price < 0) throw errors.validation(`lines[${idx}].unitPrice must be >= 0`);
            convertUnit(db, qty, line.uom, item.base_uom);
            total += qty * price;
            db.run(
              `INSERT INTO purchase_order_lines (id, po_id, line_number, item_id, ordered_qty, received_qty, uom, unit_price)
               VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
              [crypto.randomUUID(), poId, idx + 1, item.id, qty, line.uom, price]
            );
          });
          total = roundMoney(total);
        }
        db.run(
          `UPDATE purchase_orders SET expected_date = ?, notes = ?, total_amount = ?, version = version + 1, updated_at = ? WHERE id = ?`,
          [body.expectedDate || po.expected_date, body.notes !== undefined ? String(body.notes) : po.notes, total, now, poId]
        );
        const updated = db.get('SELECT * FROM purchase_orders WHERE id = ?', [poId]);
        updated.lines = db.all('SELECT * FROM purchase_order_lines WHERE po_id = ? ORDER BY line_number', [poId]);
        writeAudit(db, { req, action: 'po.update', entityType: 'purchase_order', entityId: poId, beforeState: po, afterState: updated });
        return updated;
      });
    },

    rejectPurchaseOrder(poId, body, req) {
      const po = db.get('SELECT * FROM purchase_orders WHERE id = ?', [poId]);
      if (!po) throw errors.notFound('Purchase order not found');
      if (!['draft', 'pending_approval'].includes(po.status)) {
        throw errors.conflict(`Cannot reject PO in status '${po.status}'`);
      }
      const reason = String(body?.reason || 'Rejected by approver').trim();
      const now = new Date().toISOString();
      db.run(
        `UPDATE purchase_orders SET status = 'cancelled', notes = ?, version = version + 1, updated_at = ? WHERE id = ?`,
        [`${po.notes ? po.notes + ' | ' : ''}REJECTED: ${reason}`, now, poId]
      );
      const updated = db.get('SELECT * FROM purchase_orders WHERE id = ?', [poId]);
      writeAudit(db, { req, action: 'po.reject', entityType: 'purchase_order', entityId: poId, beforeState: po, afterState: { status: 'cancelled', reason } });
      return updated;
    },

    listGoodsReceipts(query) {
      const { page, limit, offset } = parsePagination(query);
      const total = db.get('SELECT COUNT(*) AS cnt FROM goods_receipts').cnt;
      const items = db.all(
        `SELECT gr.*, po.po_number, s.name AS supplier_name, w.code AS warehouse_code, u.full_name AS received_by_name
         FROM goods_receipts gr
         JOIN purchase_orders po ON po.id = gr.po_id
         JOIN suppliers s ON s.id = po.supplier_id
         JOIN warehouses w ON w.id = gr.warehouse_id
         JOIN users u ON u.id = gr.received_by
         ORDER BY gr.received_at DESC LIMIT ? OFFSET ?`,
        [limit, offset]
      );
      for (const gr of items) {
        gr.lines = db.all(
          `SELECT grl.*, i.sku, i.name AS item_name
           FROM goods_receipt_lines grl JOIN items i ON i.id = grl.item_id WHERE grl.grn_id = ?`,
          [gr.id]
        );
      }
      return { items, pagination: { page, limit, total } };
    },

    acknowledgePurchaseOrder(poId, body, req) {
      const po = db.get('SELECT * FROM purchase_orders WHERE id = ?', [poId]);
      if (!po) throw errors.notFound('Purchase order not found');
      if (req.user.role_code === 'supplier' && po.supplier_id !== req.user.supplier_id) {
        throw errors.forbidden('Cannot acknowledge another supplier purchase order');
      }
      if (po.status !== 'approved') {
        throw errors.conflict(`Only approved POs can be acknowledged (current: ${po.status})`);
      }
      const now = new Date().toISOString();
      db.run(
        `UPDATE purchase_orders SET status = 'acknowledged', expected_date = ?, version = version + 1, updated_at = ? WHERE id = ?`,
        [body.confirmedDate || po.expected_date, now, poId]
      );
      const updated = db.get('SELECT * FROM purchase_orders WHERE id = ?', [poId]);
      writeAudit(db, { req, action: 'po.acknowledge', entityType: 'purchase_order', entityId: poId, beforeState: po, afterState: updated });
      return updated;
    },

    /**
     * Posts a Goods Receipt Note (GRN) atomically:
     * - Strictly idempotent via `Idempotency-Key` header or `idempotencyKey` body field
     * - Performs UOM conversion to item.base_uom
     * - Creates batch, stock_balance, and immutable inventory_ledger entry
     * - Updates PO line received_qty and PO status
     */
    async receiveGoods(body, req) {
      const idempotencyKey = req.headers['idempotency-key'] || body.idempotencyKey;
      requireFields({ ...body, idempotencyKey }, ['poId', 'supplierDeliveryRef', 'lines', 'idempotencyKey']);
      if (!Array.isArray(body.lines) || body.lines.length === 0) {
        throw errors.validation('Goods receipt must include at least one line');
      }

      return db.transaction(() => {
        // Duplicate receipt protection
        const dup = db.get('SELECT * FROM goods_receipts WHERE idempotency_key = ?', [idempotencyKey]);
        if (dup) {
          metrics.duplicateReceiptsBlocked += 1;
          const dupLines = db.all('SELECT * FROM goods_receipt_lines WHERE grn_id = ?', [dup.id]);
          return { grn: { ...dup, lines: dupLines }, idempotentReplay: true };
        }

        const po = db.get('SELECT * FROM purchase_orders WHERE id = ?', [body.poId]);
        if (!po) throw errors.notFound('Purchase order not found');
        if (!['approved', 'acknowledged', 'partially_received'].includes(po.status)) {
          throw errors.conflict(`Cannot receive goods against PO in status '${po.status}'`);
        }
        assertWarehouseAccess(req.user, po.warehouse_id, 'operate');

        const grnId = crypto.randomUUID();
        const grnNumber = `GRN-${new Date().getUTCFullYear()}-${String(crypto.randomInt(10000, 99999))}`;
        const now = new Date().toISOString();

        db.run(
          `INSERT INTO goods_receipts (id, grn_number, po_id, warehouse_id, supplier_delivery_ref, status, received_by, received_at, idempotency_key, notes)
           VALUES (?, ?, ?, ?, ?, 'posted', ?, ?, ?, ?)`,
          [grnId, grnNumber, po.id, po.warehouse_id, body.supplierDeliveryRef, req.user.id, now, idempotencyKey, String(body.notes || '')]
        );

        const createdLines = [];
        for (const [idx, line] of body.lines.entries()) {
          requireFields(line, ['poLineId', 'binId', 'receivedQty', 'uom', 'batchCode']);
          const poLine = db.get('SELECT * FROM purchase_order_lines WHERE id = ? AND po_id = ?', [line.poLineId, po.id]);
          if (!poLine) throw errors.notFound(`PO line not found: ${line.poLineId}`);
          const item = db.get('SELECT * FROM items WHERE id = ?', [poLine.item_id]);
          const bin = db.get('SELECT * FROM storage_bins WHERE id = ? AND warehouse_id = ?', [line.binId, po.warehouse_id]);
          if (!bin) throw errors.notFound(`Storage bin not found in warehouse ${po.warehouse_id}`);

          const receivedQty = assertPositiveNumber(line.receivedQty, `lines[${idx}].receivedQty`);
          const damagedQty = Math.max(0, Number(line.damagedQty || 0));
          if (damagedQty > receivedQty) {
            throw errors.validation(`lines[${idx}].damagedQty cannot exceed receivedQty`);
          }
          const baseQty = convertUnit(db, receivedQty, line.uom, item.base_uom);
          const damagedBaseQty = damagedQty > 0 ? convertUnit(db, damagedQty, line.uom, item.base_uom) : 0;
          const goodBaseQty = roundQty(baseQty - damagedBaseQty);
          const orderedBase = convertUnit(db, poLine.ordered_qty, poLine.uom, item.base_uom);
          const receivedBaseAlready = convertUnit(db, poLine.received_qty, poLine.uom, item.base_uom);

          if (receivedBaseAlready + baseQty > orderedBase * 1.10001) {
            throw errors.conflict(
              `Over-receipt beyond 10% tolerance for SKU ${item.sku} (ordered=${orderedBase} ${item.base_uom}, already=${receivedBaseAlready}, attempted=${baseQty})`
            );
          }

          const newPoLineReceived = convertUnit(db, receivedBaseAlready + baseQty, item.base_uom, poLine.uom);
          const unitCostBase = roundQty(Number(poLine.unit_price) * (receivedQty / baseQty));
          const qualityStatus = line.autoRelease ? 'released' : 'pending';

          // Create primary batch for good quantity (if any)
          const batchId = crypto.randomUUID();
          const primaryQty = goodBaseQty > 0 ? goodBaseQty : baseQty;
          const primaryStatus = goodBaseQty > 0 ? qualityStatus : 'quarantine';
          const primaryBatchCode = String(line.batchCode).trim();
          db.run(
            `INSERT INTO batches (id, batch_code, item_id, source_type, source_ref_id, supplier_id, warehouse_id, bin_id, initial_qty, remaining_qty, uom, unit_cost, quality_status, manufacture_date, expiry_date, received_at, created_at)
             VALUES (?, ?, ?, 'purchase_receipt', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              batchId, primaryBatchCode, item.id, grnId, po.supplier_id, po.warehouse_id, bin.id,
              primaryQty, primaryQty, item.base_uom, unitCostBase, primaryStatus,
              line.manufactureDate || null, line.expiryDate || null, now, now,
            ]
          );

          // Create stock balance
          db.run(
            `INSERT INTO stock_balances (id, item_id, warehouse_id, bin_id, batch_id, on_hand_qty, reserved_qty, version, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, 0, 1, ?)`,
            [crypto.randomUUID(), item.id, po.warehouse_id, bin.id, batchId, primaryQty, now]
          );

          // Append immutable inventory ledger entry
          db.run(
            `INSERT INTO inventory_ledger (entry_uuid, item_id, warehouse_id, bin_id, batch_id, movement_type, qty_delta, reserved_delta, balance_after, unit_cost, reference_type, reference_id, idempotency_key, reason, actor_id, created_at)
             VALUES (?, ?, ?, ?, ?, 'goods_receipt', ?, 0, ?, ?, 'goods_receipt', ?, ?, ?, ?, ?)`,
            [
              crypto.randomUUID(), item.id, po.warehouse_id, bin.id, batchId, primaryQty, primaryQty,
              unitCostBase, grnId, `grn-${idempotencyKey}-${idx}`, `Receipt against ${po.po_number}`, req.user.id, now,
            ]
          );

          // If partial damage occurred, isolate damaged qty in a separate QUARANTINE batch automatically
          let quarantineBatchCode = null;
          if (goodBaseQty > 0 && damagedBaseQty > 0) {
            const qBin = db.get('SELECT * FROM storage_bins WHERE is_quarantine = 1 LIMIT 1') || bin;
            const qBatchId = crypto.randomUUID();
            quarantineBatchCode = `${primaryBatchCode}-DMG`;
            db.run(
              `INSERT INTO batches (id, batch_code, item_id, source_type, source_ref_id, supplier_id, warehouse_id, bin_id, initial_qty, remaining_qty, uom, unit_cost, quality_status, received_at, created_at)
               VALUES (?, ?, ?, 'purchase_receipt', ?, ?, ?, ?, ?, ?, ?, ?, 'quarantine', ?, ?)`,
              [qBatchId, quarantineBatchCode, item.id, grnId, po.supplier_id, qBin.warehouse_id, qBin.id, damagedBaseQty, damagedBaseQty, item.base_uom, unitCostBase, now, now]
            );
            db.run(
              `INSERT INTO stock_balances (id, item_id, warehouse_id, bin_id, batch_id, on_hand_qty, reserved_qty, version, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, 0, 1, ?)`,
              [crypto.randomUUID(), item.id, qBin.warehouse_id, qBin.id, qBatchId, damagedBaseQty, now]
            );
            db.run(
              `INSERT INTO inventory_ledger (entry_uuid, item_id, warehouse_id, bin_id, batch_id, movement_type, qty_delta, reserved_delta, balance_after, unit_cost, reference_type, reference_id, idempotency_key, reason, actor_id, created_at)
               VALUES (?, ?, ?, ?, ?, 'quality_hold', ?, 0, ?, ?, 'goods_receipt', ?, ?, ?, ?, ?)`,
              [crypto.randomUUID(), item.id, qBin.warehouse_id, qBin.id, qBatchId, damagedBaseQty, damagedBaseQty, unitCostBase, grnId, `grn-dmg-${idempotencyKey}-${idx}`, `Damaged on receipt (${po.po_number})`, req.user.id, now]
            );
          }

          // Record GRN line
          const grnLineId = crypto.randomUUID();
          db.run(
            `INSERT INTO goods_receipt_lines (id, grn_id, po_line_id, item_id, bin_id, batch_code, received_qty, uom, base_qty, unit_cost, manufacture_date, expiry_date)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              grnLineId, grnId, poLine.id, item.id, bin.id, primaryBatchCode,
              receivedQty, line.uom, baseQty, unitCostBase, line.manufactureDate || null, line.expiryDate || null,
            ]
          );

          // Update PO line
          db.run('UPDATE purchase_order_lines SET received_qty = ? WHERE id = ?', [newPoLineReceived, poLine.id]);
          createdLines.push({ id: grnLineId, batchId, batchCode: primaryBatchCode, quarantineBatchCode, damagedBaseQty, itemId: item.id, sku: item.sku, baseQty, goodBaseQty, uom: item.base_uom, qualityStatus: primaryStatus });
        }

        // Update PO overall status
        const allLines = db.all('SELECT ordered_qty, received_qty FROM purchase_order_lines WHERE po_id = ?', [po.id]);
        const fullyReceived = allLines.every((l) => Number(l.received_qty) >= Number(l.ordered_qty) - 0.0001);
        const newStatus = fullyReceived ? 'received' : 'partially_received';
        db.run('UPDATE purchase_orders SET status = ?, version = version + 1, updated_at = ? WHERE id = ?', [newStatus, now, po.id]);

        const grn = db.get('SELECT * FROM goods_receipts WHERE id = ?', [grnId]);
        writeAudit(db, { req, action: 'grn.post', entityType: 'goods_receipt', entityId: grnId, afterState: { grn, lines: createdLines, poStatus: newStatus } });
        return { grn: { ...grn, lines: createdLines, poStatus: newStatus }, idempotentReplay: false };
      });
    },
  };
}
