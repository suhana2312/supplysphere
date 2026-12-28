-- Migration 004: Inventory Ledger (Append-Only), Stock Balances, Batches & Adjustments
-- Domain Owner: Inventory & Traceability (services/api)

CREATE TABLE batches (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    batch_code          VARCHAR(64) NOT NULL UNIQUE,
    item_id             UUID NOT NULL REFERENCES items(id) ON DELETE RESTRICT,
    source_type         VARCHAR(24) NOT NULL CHECK (source_type IN ('purchase_receipt', 'production_output', 'opening_balance')),
    source_ref_id       UUID NULL,
    supplier_id         UUID NULL REFERENCES suppliers(id),
    warehouse_id        UUID NOT NULL REFERENCES warehouses(id),
    bin_id              UUID NOT NULL REFERENCES storage_bins(id),
    initial_qty         NUMERIC(14,4) NOT NULL CHECK (initial_qty >= 0),
    remaining_qty       NUMERIC(14,4) NOT NULL CHECK (remaining_qty >= 0),
    uom                 VARCHAR(16) NOT NULL REFERENCES units_of_measure(code),
    unit_cost           NUMERIC(14,4) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
    quality_status      VARCHAR(24) NOT NULL DEFAULT 'pending'
                        CHECK (quality_status IN ('pending', 'released', 'hold', 'quarantine', 'rejected')),
    manufacture_date    DATE NULL,
    expiry_date         DATE NULL,
    received_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (remaining_qty <= initial_qty)
);

-- Materialized transactional balance row per (item, warehouse, bin, batch) for row-level FOR UPDATE locking
CREATE TABLE stock_balances (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    item_id             UUID NOT NULL REFERENCES items(id) ON DELETE RESTRICT,
    warehouse_id        UUID NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
    bin_id              UUID NOT NULL REFERENCES storage_bins(id) ON DELETE RESTRICT,
    batch_id            UUID NOT NULL REFERENCES batches(id) ON DELETE RESTRICT,
    on_hand_qty         NUMERIC(14,4) NOT NULL DEFAULT 0 CHECK (on_hand_qty >= 0),
    reserved_qty        NUMERIC(14,4) NOT NULL DEFAULT 0 CHECK (reserved_qty >= 0),
    available_qty       NUMERIC(14,4) GENERATED ALWAYS AS (on_hand_qty - reserved_qty) STORED,
    version             INT NOT NULL DEFAULT 1,
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (item_id, warehouse_id, bin_id, batch_id),
    CHECK (reserved_qty <= on_hand_qty)
);

-- Immutable append-only inventory ledger
CREATE TABLE inventory_ledger (
    id                  BIGSERIAL PRIMARY KEY,
    entry_uuid          UUID NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    item_id             UUID NOT NULL REFERENCES items(id) ON DELETE RESTRICT,
    warehouse_id        UUID NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
    bin_id              UUID NOT NULL REFERENCES storage_bins(id) ON DELETE RESTRICT,
    batch_id            UUID NOT NULL REFERENCES batches(id) ON DELETE RESTRICT,
    movement_type       VARCHAR(32) NOT NULL CHECK (movement_type IN (
        'goods_receipt', 'reservation_hold', 'reservation_release',
        'production_issue', 'production_output', 'production_scrap',
        'quality_hold', 'quality_release', 'quality_reject',
        'transfer_in', 'transfer_out', 'adjustment_in', 'adjustment_out',
        'dispatch_out', 'receipt_reversal'
    )),
    qty_delta           NUMERIC(14,4) NOT NULL,
    reserved_delta      NUMERIC(14,4) NOT NULL DEFAULT 0,
    balance_after       NUMERIC(14,4) NOT NULL CHECK (balance_after >= 0),
    unit_cost           NUMERIC(14,4) NOT NULL DEFAULT 0,
    reference_type      VARCHAR(40) NOT NULL,
    reference_id        VARCHAR(80) NOT NULL,
    idempotency_key     VARCHAR(160) NULL UNIQUE,
    reason              TEXT NOT NULL DEFAULT '',
    actor_id            UUID NOT NULL REFERENCES users(id),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Trigger to enforce ledger immutability (no UPDATE or DELETE allowed)
CREATE OR REPLACE FUNCTION prevent_ledger_mutation()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'inventory_ledger is append-only; % operations are forbidden', TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_inventory_ledger_immutable
BEFORE UPDATE OR DELETE ON inventory_ledger
FOR EACH ROW EXECUTE FUNCTION prevent_ledger_mutation();

CREATE TABLE stock_adjustments (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    adjustment_number   VARCHAR(40) NOT NULL UNIQUE,
    item_id             UUID NOT NULL REFERENCES items(id),
    warehouse_id        UUID NOT NULL REFERENCES warehouses(id),
    bin_id              UUID NOT NULL REFERENCES storage_bins(id),
    batch_id            UUID NOT NULL REFERENCES batches(id),
    qty_delta           NUMERIC(14,4) NOT NULL CHECK (qty_delta <> 0),
    estimated_value     NUMERIC(14,2) NOT NULL DEFAULT 0,
    reason_code         VARCHAR(40) NOT NULL CHECK (reason_code IN ('cycle_count', 'damage', 'shrinkage', 'found_stock', 'expired', 'reconciliation')),
    justification       TEXT NOT NULL,
    status              VARCHAR(24) NOT NULL DEFAULT 'pending_approval' CHECK (status IN ('pending_approval', 'approved', 'rejected')),
    requested_by        UUID NOT NULL REFERENCES users(id),
    approved_by         UUID NULL REFERENCES users(id),
    idempotency_key     VARCHAR(128) NULL UNIQUE,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    resolved_at         TIMESTAMPTZ NULL
);

CREATE INDEX idx_batches_item_status ON batches(item_id, quality_status);
CREATE INDEX idx_batches_received_at ON batches(received_at);
CREATE INDEX idx_stock_balances_item_wh ON stock_balances(item_id, warehouse_id);
CREATE INDEX idx_ledger_item_time ON inventory_ledger(item_id, created_at DESC);
CREATE INDEX idx_ledger_batch ON inventory_ledger(batch_id, created_at);
CREATE INDEX idx_ledger_ref ON inventory_ledger(reference_type, reference_id);
