-- Migration 003: Procurement — Purchase Orders, PO Lines, Goods Receipts, GRN Lines
-- Domain Owner: Procurement & Receiving (services/api)

CREATE TABLE purchase_orders (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    po_number           VARCHAR(40) NOT NULL UNIQUE,
    supplier_id         UUID NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
    plant_id            UUID NOT NULL REFERENCES plants(id) ON DELETE RESTRICT,
    warehouse_id        UUID NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
    status              VARCHAR(32) NOT NULL DEFAULT 'draft'
                        CHECK (status IN ('draft', 'pending_approval', 'approved', 'acknowledged', 'partially_received', 'received', 'closed', 'cancelled')),
    currency            CHAR(3) NOT NULL DEFAULT 'USD',
    total_amount        NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
    expected_date       DATE NOT NULL,
    notes               TEXT NOT NULL DEFAULT '',
    created_by          UUID NOT NULL REFERENCES users(id),
    approved_by         UUID NULL REFERENCES users(id),
    approved_at         TIMESTAMPTZ NULL,
    idempotency_key     VARCHAR(128) NULL UNIQUE,
    version             INT NOT NULL DEFAULT 1,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE purchase_order_lines (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    po_id               UUID NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
    line_number         INT NOT NULL CHECK (line_number > 0),
    item_id             UUID NOT NULL REFERENCES items(id) ON DELETE RESTRICT,
    ordered_qty         NUMERIC(14,4) NOT NULL CHECK (ordered_qty > 0),
    received_qty        NUMERIC(14,4) NOT NULL DEFAULT 0 CHECK (received_qty >= 0),
    uom                 VARCHAR(16) NOT NULL REFERENCES units_of_measure(code),
    unit_price          NUMERIC(14,4) NOT NULL CHECK (unit_price >= 0),
    line_total          NUMERIC(14,2) GENERATED ALWAYS AS (ROUND(ordered_qty * unit_price, 2)) STORED,
    UNIQUE (po_id, line_number),
    CHECK (received_qty <= ordered_qty * 1.10) -- 10% max over-receipt tolerance
);

CREATE TABLE goods_receipts (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    grn_number          VARCHAR(40) NOT NULL UNIQUE,
    po_id               UUID NOT NULL REFERENCES purchase_orders(id) ON DELETE RESTRICT,
    warehouse_id        UUID NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
    supplier_delivery_ref VARCHAR(80) NOT NULL,
    status              VARCHAR(24) NOT NULL DEFAULT 'posted' CHECK (status IN ('draft', 'posted', 'quarantined', 'reversed')),
    received_by         UUID NOT NULL REFERENCES users(id),
    received_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    idempotency_key     VARCHAR(128) NOT NULL UNIQUE, -- prevents duplicate receipt posting
    notes               TEXT NOT NULL DEFAULT ''
);

CREATE TABLE goods_receipt_lines (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    grn_id              UUID NOT NULL REFERENCES goods_receipts(id) ON DELETE CASCADE,
    po_line_id          UUID NOT NULL REFERENCES purchase_order_lines(id) ON DELETE RESTRICT,
    item_id             UUID NOT NULL REFERENCES items(id) ON DELETE RESTRICT,
    bin_id              UUID NOT NULL REFERENCES storage_bins(id) ON DELETE RESTRICT,
    batch_code          VARCHAR(64) NOT NULL,
    received_qty        NUMERIC(14,4) NOT NULL CHECK (received_qty > 0),
    uom                 VARCHAR(16) NOT NULL REFERENCES units_of_measure(code),
    base_qty            NUMERIC(14,4) NOT NULL CHECK (base_qty > 0),
    unit_cost           NUMERIC(14,4) NOT NULL CHECK (unit_cost >= 0),
    manufacture_date    DATE NULL,
    expiry_date         DATE NULL,
    CHECK (expiry_date IS NULL OR manufacture_date IS NULL OR expiry_date > manufacture_date)
);

CREATE INDEX idx_po_supplier_status ON purchase_orders(supplier_id, status);
CREATE INDEX idx_po_expected_date ON purchase_orders(expected_date) WHERE status IN ('approved', 'acknowledged', 'partially_received');
CREATE INDEX idx_po_lines_po ON purchase_order_lines(po_id);
CREATE INDEX idx_grn_po ON goods_receipts(po_id);
CREATE INDEX idx_grn_lines_item_batch ON goods_receipt_lines(item_id, batch_code);
