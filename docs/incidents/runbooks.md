# SupplySphere Incident Simulation Runbooks (Assessment 15)

All 6 incident scenarios are reproduced, diagnosed, resolved, and regression-verified automatically by `node scripts/run_incident_simulation.mjs` (results saved in [docs/evidence/incident-simulation-report.json](../evidence/incident-simulation-report.json)).

## 1. Stock Mismatch (Balance vs. Ledger Drift)
- **Symptom:** Materialized `stock_balances.on_hand_qty` differs from `SUM(inventory_ledger.qty_delta)`.
- **Detection:** `GET /api/v1/inventory/reconcile` returns `consistent: false` with exact per-batch drift.
- **Root Cause:** Out-of-band direct SQL update bypassing the ledger service.
- **Remediation:** Never mutate `inventory_ledger`; issue a compensating auditable `stock_adjustment` (`reason_code: reconciliation`) with Finance approval and reconcile balance to ledger sum.
- **Prevention:** Immutable DB trigger (`trg_inventory_ledger_immutable`), least-privilege DB roles, and scheduled reconciliation check.

## 2. Failed Work Order (Insufficient Released Stock)
- **Symptom:** Work order reservation returns HTTP `409 CONFLICT` despite raw material appearing in warehouse.
- **Detection:** Inspect `batches.quality_status` and `stock_balances.reserved_qty`.
- **Root Cause:** Raw batch is in `pending` / `hold` / `quarantine` quality status OR already reserved by another concurrent WO.
- **Remediation:** Route lot to QC inspection (`POST /api/v1/quality/inspections`) or trigger expedited PO from MRP shortage report.
- **Prevention:** Atomic FIFO reservation enforces `quality_status = 'released'` and rolls back on partial availability.

## 3. Incorrect / Circular BOM
- **Symptom:** MRP or BOM creation rejects or produces runaway component explosion.
- **Detection:** HTTP `422` `Circular BOM detected` from `services/planning-service` or `services/api`.
- **Root Cause:** Self-referencing item or mutual cycle (`SKU-A -> SKU-B -> SKU-A`) in BOM graph.
- **Remediation:** Supersede bad BOM version via new versioned BOM (immutable history), never edit active BOM used by released WOs.
- **Prevention:** Cycle detection + max nesting depth guard (10) in both Express API and FastAPI MRP service.

## 4. Supplier Delay Webhook
- **Symptom:** Critical raw material delivery slips past planned production start date.
- **Detection:** HMAC-verified `shipment.delayed` webhook updates `purchase_orders.expected_date` and appends audit trail.
- **Root Cause:** External supplier disruption.
- **Remediation:** Re-run FastAPI MRP (`/api/v1/mrp/run`) to flag `expedite_required: true`, re-prioritize WOs, or split order to alternate supplier.
- **Prevention:** Safety stock buffer from ROP calculation + supplier scorecard monitoring.

## 5. Duplicate Goods Receipt (Retry Storm)
- **Symptom:** Warehouse tablet retries `POST /api/v1/goods-receipts` after network timeout.
- **Detection:** Same `Idempotency-Key` matches unique constraint on `goods_receipts.idempotency_key`; metric `supplysphere_duplicate_receipts_blocked_total` increments.
- **Root Cause:** Client timeout / duplicate submit.
- **Remediation:** API returns HTTP `200` with `idempotentReplay: true` and the original GRN; stock and ledger are NOT double-credited.
- **Prevention:** Mandatory `Idempotency-Key` header + DB `UNIQUE` constraint.

## 6. Production Queue Backlog & Dead-Letter Recovery
- **Symptom:** Background job fails repeatedly and stops retrying.
- **Detection:** `GET /api/v1/jobs?status=dead_letter` and dashboard `deadLetterJobs` KPI > 0.
- **Root Cause:** Downstream transient outage or malformed job payload exceeding `max_attempts`.
- **Remediation:** Fix root cause, inspect `last_error`, then call `POST /api/v1/jobs/:id/replay` to reset attempts and re-queue safely.
- **Prevention:** Exponential backoff retries, idempotent job handlers, and Prometheus alert rules.
