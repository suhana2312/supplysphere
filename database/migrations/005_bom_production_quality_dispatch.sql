-- Migration 005: Versioned BOMs, Work Centers, Work Orders, Reservations, Traceability, Quality & Dispatch
-- Domain Owner: Production, Quality & Dispatch (services/api)

CREATE TABLE boms (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    bom_code            VARCHAR(40) NOT NULL,
    finished_item_id    UUID NOT NULL REFERENCES items(id) ON DELETE RESTRICT,
    version             INT NOT NULL CHECK (version > 0),
    status              VARCHAR(24) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'superseded', 'archived')),
    output_qty          NUMERIC(14,4) NOT NULL DEFAULT 1 CHECK (output_qty > 0),
    output_uom          VARCHAR(16) NOT NULL REFERENCES units_of_measure(code),
    effective_from      DATE NOT NULL,
    effective_to        DATE NULL,
    notes               TEXT NOT NULL DEFAULT '',
    created_by          UUID NOT NULL REFERENCES users(id),
    approved_by         UUID NULL REFERENCES users(id),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (bom_code, version),
    CHECK (effective_to IS NULL OR effective_to > effective_from)
);

CREATE TABLE bom_lines (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    bom_id              UUID NOT NULL REFERENCES boms(id) ON DELETE CASCADE,
    line_number         INT NOT NULL CHECK (line_number > 0),
    component_item_id   UUID NOT NULL REFERENCES items(id) ON DELETE RESTRICT,
    qty_per_output      NUMERIC(14,6) NOT NULL CHECK (qty_per_output > 0),
    uom                 VARCHAR(16) NOT NULL REFERENCES units_of_measure(code),
    scrap_factor_pct    NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (scrap_factor_pct >= 0 AND scrap_factor_pct < 100),
    UNIQUE (bom_id, line_number)
);

CREATE TABLE work_centers (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    plant_id            UUID NOT NULL REFERENCES plants(id),
    code                VARCHAR(32) NOT NULL UNIQUE,
    name                VARCHAR(120) NOT NULL,
    capacity_hours_day  NUMERIC(6,2) NOT NULL DEFAULT 16 CHECK (capacity_hours_day > 0),
    efficiency_pct      NUMERIC(5,2) NOT NULL DEFAULT 85 CHECK (efficiency_pct > 0 AND efficiency_pct <= 100),
    hourly_rate         NUMERIC(10,2) NOT NULL DEFAULT 0
);

CREATE TABLE work_orders (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    wo_number           VARCHAR(40) NOT NULL UNIQUE,
    plant_id            UUID NOT NULL REFERENCES plants(id),
    work_center_id      UUID NOT NULL REFERENCES work_centers(id),
    warehouse_id        UUID NOT NULL REFERENCES warehouses(id),
    finished_item_id    UUID NOT NULL REFERENCES items(id),
    bom_id              UUID NOT NULL REFERENCES boms(id),
    planned_qty         NUMERIC(14,4) NOT NULL CHECK (planned_qty > 0),
    produced_qty        NUMERIC(14,4) NOT NULL DEFAULT 0 CHECK (produced_qty >= 0),
    scrap_qty           NUMERIC(14,4) NOT NULL DEFAULT 0 CHECK (scrap_qty >= 0),
    status              VARCHAR(24) NOT NULL DEFAULT 'draft'
                        CHECK (status IN ('draft', 'planned', 'reserved', 'released', 'in_progress', 'completed', 'quality_hold', 'closed', 'cancelled')),
    priority            INT NOT NULL DEFAULT 3 CHECK (priority BETWEEN 1 AND 5),
    scheduled_start     TIMESTAMPTZ NOT NULL,
    scheduled_end       TIMESTAMPTZ NOT NULL,
    actual_start        TIMESTAMPTZ NULL,
    actual_end          TIMESTAMPTZ NULL,
    output_batch_id     UUID NULL REFERENCES batches(id),
    created_by          UUID NOT NULL REFERENCES users(id),
    version             INT NOT NULL DEFAULT 1,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (scheduled_end > scheduled_start)
);

CREATE TABLE material_reservations (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    work_order_id       UUID NOT NULL REFERENCES work_orders(id) ON DELETE RESTRICT,
    item_id             UUID NOT NULL REFERENCES items(id) ON DELETE RESTRICT,
    stock_balance_id    UUID NOT NULL REFERENCES stock_balances(id) ON DELETE RESTRICT,
    batch_id            UUID NOT NULL REFERENCES batches(id) ON DELETE RESTRICT,
    reserved_qty        NUMERIC(14,4) NOT NULL CHECK (reserved_qty > 0),
    consumed_qty        NUMERIC(14,4) NOT NULL DEFAULT 0 CHECK (consumed_qty >= 0),
    status              VARCHAR(24) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'partially_consumed', 'consumed', 'released')),
    idempotency_key     VARCHAR(128) NULL UNIQUE,
    created_by          UUID NOT NULL REFERENCES users(id),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (consumed_qty <= reserved_qty)
);

-- Genealogy / Traceability link: which input batches went into which finished-good batch
CREATE TABLE batch_genealogy (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    parent_batch_id     UUID NOT NULL REFERENCES batches(id) ON DELETE RESTRICT, -- consumed raw batch
    child_batch_id      UUID NOT NULL REFERENCES batches(id) ON DELETE RESTRICT, -- produced FG batch
    work_order_id       UUID NOT NULL REFERENCES work_orders(id) ON DELETE RESTRICT,
    consumed_qty        NUMERIC(14,4) NOT NULL CHECK (consumed_qty > 0),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (parent_batch_id, child_batch_id, work_order_id)
);

CREATE TABLE quality_inspections (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    inspection_number   VARCHAR(40) NOT NULL UNIQUE,
    batch_id            UUID NOT NULL REFERENCES batches(id) ON DELETE RESTRICT,
    item_id             UUID NOT NULL REFERENCES items(id) ON DELETE RESTRICT,
    inspection_type     VARCHAR(24) NOT NULL CHECK (inspection_type IN ('incoming', 'in_process', 'final')),
    reference_type      VARCHAR(40) NOT NULL,
    reference_id        UUID NULL,
    inspector_id        UUID NOT NULL REFERENCES users(id),
    sample_size         INT NOT NULL CHECK (sample_size > 0),
    defect_count        INT NOT NULL DEFAULT 0 CHECK (defect_count >= 0 AND defect_count <= sample_size),
    disposition         VARCHAR(24) NOT NULL CHECK (disposition IN ('pending', 'passed', 'hold', 'quarantine', 'rejected')),
    measurements_json   JSONB NOT NULL DEFAULT '{}'::jsonb,
    notes               TEXT NOT NULL DEFAULT '',
    inspected_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE dispatches (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    dispatch_number     VARCHAR(40) NOT NULL UNIQUE,
    customer_name       VARCHAR(160) NOT NULL,
    destination         VARCHAR(200) NOT NULL,
    warehouse_id        UUID NOT NULL REFERENCES warehouses(id),
    carrier_code        VARCHAR(40) NOT NULL DEFAULT 'MOCK_CARRIER',
    tracking_number     VARCHAR(80) NULL,
    status              VARCHAR(24) NOT NULL DEFAULT 'draft'
                        CHECK (status IN ('draft', 'ready', 'shipped', 'delivered', 'cancelled')),
    created_by          UUID NOT NULL REFERENCES users(id),
    shipped_at          TIMESTAMPTZ NULL,
    delivered_at        TIMESTAMPTZ NULL,
    idempotency_key     VARCHAR(128) NULL UNIQUE,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE dispatch_lines (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    dispatch_id         UUID NOT NULL REFERENCES dispatches(id) ON DELETE CASCADE,
    item_id             UUID NOT NULL REFERENCES items(id),
    batch_id            UUID NOT NULL REFERENCES batches(id),
    bin_id              UUID NOT NULL REFERENCES storage_bins(id),
    qty                 NUMERIC(14,4) NOT NULL CHECK (qty > 0),
    uom                 VARCHAR(16) NOT NULL REFERENCES units_of_measure(code)
);

CREATE INDEX idx_boms_item_status ON boms(finished_item_id, status);
CREATE INDEX idx_wo_status_sched ON work_orders(status, scheduled_start);
CREATE INDEX idx_reservations_wo ON material_reservations(work_order_id, status);
CREATE INDEX idx_genealogy_child ON batch_genealogy(child_batch_id);
CREATE INDEX idx_genealogy_parent ON batch_genealogy(parent_batch_id);
CREATE INDEX idx_qc_batch ON quality_inspections(batch_id, inspected_at DESC);
CREATE INDEX idx_dispatch_status ON dispatches(status);
