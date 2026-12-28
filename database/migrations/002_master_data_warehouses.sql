-- Migration 002: Master Data — Warehouses, Bins, Units, Conversions, Items, Suppliers
-- Domain Owner: Master Data & Warehouse Management (services/api)

CREATE TABLE units_of_measure (
    code            VARCHAR(16) PRIMARY KEY,
    name            VARCHAR(64) NOT NULL,
    dimension       VARCHAR(24) NOT NULL CHECK (dimension IN ('mass', 'volume', 'count', 'length', 'area')),
    is_base         BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE unit_conversions (
    from_unit       VARCHAR(16) NOT NULL REFERENCES units_of_measure(code),
    to_unit         VARCHAR(16) NOT NULL REFERENCES units_of_measure(code),
    factor          NUMERIC(18,8) NOT NULL CHECK (factor > 0),
    PRIMARY KEY (from_unit, to_unit)
);

CREATE TABLE warehouses (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    plant_id        UUID NOT NULL REFERENCES plants(id) ON DELETE RESTRICT,
    code            VARCHAR(32) NOT NULL UNIQUE,
    name            VARCHAR(120) NOT NULL,
    type            VARCHAR(24) NOT NULL CHECK (type IN ('raw_material', 'wip', 'finished_goods', 'quarantine', 'general')),
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE storage_bins (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    warehouse_id    UUID NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
    code            VARCHAR(40) NOT NULL,
    zone            VARCHAR(32) NOT NULL,
    rack            VARCHAR(16) NOT NULL,
    level           VARCHAR(16) NOT NULL,
    capacity_qty    NUMERIC(14,4) NOT NULL CHECK (capacity_qty > 0),
    is_quarantine   BOOLEAN NOT NULL DEFAULT FALSE,
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    UNIQUE (warehouse_id, code)
);

CREATE TABLE items (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sku             VARCHAR(48) NOT NULL UNIQUE,
    name            VARCHAR(160) NOT NULL,
    category        VARCHAR(40) NOT NULL CHECK (category IN ('raw_material', 'sub_assembly', 'finished_good', 'consumable', 'packaging')),
    base_uom        VARCHAR(16) NOT NULL REFERENCES units_of_measure(code),
    unit_cost       NUMERIC(14,4) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
    reorder_point   NUMERIC(14,4) NOT NULL DEFAULT 0 CHECK (reorder_point >= 0),
    safety_stock    NUMERIC(14,4) NOT NULL DEFAULT 0 CHECK (safety_stock >= 0),
    lead_time_days  INT NOT NULL DEFAULT 7 CHECK (lead_time_days >= 0),
    lot_tracked     BOOLEAN NOT NULL DEFAULT TRUE,
    shelf_life_days INT NULL CHECK (shelf_life_days IS NULL OR shelf_life_days > 0),
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE suppliers (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code            VARCHAR(32) NOT NULL UNIQUE,
    name            VARCHAR(160) NOT NULL,
    contact_email   VARCHAR(180) NOT NULL,
    contact_phone   VARCHAR(40) NOT NULL DEFAULT '',
    country         VARCHAR(64) NOT NULL DEFAULT 'US',
    payment_terms   VARCHAR(32) NOT NULL DEFAULT 'NET30',
    lead_time_days  INT NOT NULL DEFAULT 7 CHECK (lead_time_days >= 0),
    status          VARCHAR(24) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'onboarding', 'on_hold', 'inactive')),
    rating          NUMERIC(3,2) NOT NULL DEFAULT 0 CHECK (rating >= 0 AND rating <= 5),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE users
    ADD CONSTRAINT fk_users_supplier FOREIGN KEY (supplier_id) REFERENCES suppliers(id);

ALTER TABLE user_warehouse_scopes
    ADD CONSTRAINT fk_user_wh_scope_warehouse FOREIGN KEY (warehouse_id) REFERENCES warehouses(id) ON DELETE CASCADE;

CREATE INDEX idx_bins_warehouse ON storage_bins(warehouse_id);
CREATE INDEX idx_items_category ON items(category) WHERE is_active = TRUE;
CREATE INDEX idx_suppliers_status ON suppliers(status);
