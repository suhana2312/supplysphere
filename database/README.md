# SupplySphere Database Schema & Concurrency Design (Assessment 03)

## Overview
PostgreSQL 16 is the authoritative **system of record** for SupplySphere. The schema spans 6 sequentially numbered migrations (`001`–`006`) with matching rollback scripts in `rollbacks/`.

## Key Design Decisions

1. **Append-Only Inventory Ledger (`inventory_ledger`)**
   - Every movement (receipt, reservation, issue, production output, quality hold/release, adjustment, dispatch) appends a signed delta row with `balance_after`, `reference_type`, `reference_id`, `actor_id`, and optional `idempotency_key`.
   - A PostgreSQL `BEFORE UPDATE OR DELETE` trigger (`trg_inventory_ledger_immutable`) strictly forbids mutations to historical ledger entries. Corrections are made only via compensating entries (e.g., `receipt_reversal`, `adjustment_in/out`).

2. **Concurrency Control for Stock Reservations (Capstone Challenge)**
   - Multiple production work orders competing for limited raw materials lock `stock_balances` rows in deterministic UUID order using `SELECT ... FROM stock_balances WHERE ... ORDER BY id FOR UPDATE` inside a single `READ COMMITTED` transaction (deterministic lock ordering prevents deadlocks).
   - Database-level `CHECK (reserved_qty <= on_hand_qty)` and `CHECK (on_hand_qty >= 0)` guarantee physical invariants cannot be broken even under application bugs.
   - Generated column `available_qty = on_hand_qty - reserved_qty` prevents stale availability caches.

3. **Idempotency & Duplicate Prevention**
   - `goods_receipts.idempotency_key` (`UNIQUE NOT NULL`) guarantees retries of receiving requests never double-credit stock.
   - `webhook_events(provider, event_id)` (`UNIQUE`) guarantees supplier/carrier webhook replays are safely deduplicated.
   - `idempotency_keys` stores request hashes and cached responses for replay-safe mutation endpoints.

4. **Batch Genealogy & Quality Traceability**
   - `batch_genealogy` links every consumed raw-material `parent_batch_id` to every produced finished-good `child_batch_id` and `work_order_id`, enabling instant forward/backward recall tracing.
   - `batches.quality_status` enforces that only `released` batches can be consumed in production or dispatched to customers.

5. **Unit-of-Measure Precision**
   - All quantities use `NUMERIC(14,4)` (no floating-point drift).
   - `unit_conversions` stores explicit conversion factors (`kg ↔ g`, `L ↔ mL`, `box ↔ ea`).

6. **Local Sandbox Driver Disclosure**
   - When running without a live PostgreSQL instance (e.g., offline evaluation sandbox), `services/api` automatically uses Node.js 24's built-in `node:sqlite` ACID engine with matching tables, constraints, `CHECK` guards, `UNIQUE` keys, triggers enforcing ledger immutability, and serialized `BEGIN IMMEDIATE` write transactions. Production and Docker Compose run against PostgreSQL 16 via `pg`.

## Migration Sequence Validation
Run:
```bash
node scripts/validate_migrations.mjs
```
