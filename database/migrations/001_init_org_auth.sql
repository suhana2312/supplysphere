-- Migration 001: Organization, Plants, Departments, Users, RBAC & Auth Sessions
-- Domain Owner: Identity & Authorization (services/api)

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE plants (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code            VARCHAR(20) NOT NULL UNIQUE,
    name            VARCHAR(120) NOT NULL,
    location        VARCHAR(160) NOT NULL,
    timezone        VARCHAR(64) NOT NULL DEFAULT 'UTC',
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE departments (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    plant_id        UUID NOT NULL REFERENCES plants(id) ON DELETE RESTRICT,
    code            VARCHAR(32) NOT NULL,
    name            VARCHAR(100) NOT NULL,
    cost_center     VARCHAR(32) NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (plant_id, code)
);

CREATE TABLE roles (
    code            VARCHAR(40) PRIMARY KEY,
    display_name    VARCHAR(80) NOT NULL,
    description     TEXT NOT NULL,
    po_approval_limit NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (po_approval_limit >= 0),
    adjustment_approval_limit NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (adjustment_approval_limit >= 0)
);

CREATE TABLE permissions (
    code            VARCHAR(80) PRIMARY KEY,
    module          VARCHAR(40) NOT NULL,
    description     TEXT NOT NULL
);

CREATE TABLE role_permissions (
    role_code       VARCHAR(40) NOT NULL REFERENCES roles(code) ON DELETE CASCADE,
    permission_code VARCHAR(80) NOT NULL REFERENCES permissions(code) ON DELETE CASCADE,
    PRIMARY KEY (role_code, permission_code)
);

CREATE TABLE users (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email           VARCHAR(180) NOT NULL UNIQUE,
    full_name       VARCHAR(120) NOT NULL,
    password_hash   TEXT NOT NULL,
    role_code       VARCHAR(40) NOT NULL REFERENCES roles(code),
    plant_id        UUID REFERENCES plants(id),
    department_id   UUID REFERENCES departments(id),
    supplier_id     UUID NULL, -- FK added in 002 after suppliers table creation
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (
        (role_code = 'supplier' AND supplier_id IS NOT NULL)
        OR (role_code <> 'supplier')
    )
);

CREATE TABLE user_warehouse_scopes (
    user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    warehouse_id    UUID NOT NULL, -- FK added in 002 after warehouses table creation
    access_level    VARCHAR(20) NOT NULL CHECK (access_level IN ('read', 'operate', 'approve')),
    granted_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, warehouse_id)
);

CREATE TABLE refresh_tokens (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash      CHAR(64) NOT NULL UNIQUE,
    family_id       UUID NOT NULL,
    expires_at      TIMESTAMPTZ NOT NULL,
    revoked_at      TIMESTAMPTZ NULL,
    replaced_by_id  UUID NULL REFERENCES refresh_tokens(id),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_users_role ON users(role_code);
CREATE INDEX idx_users_plant ON users(plant_id);
CREATE INDEX idx_refresh_tokens_user_active ON refresh_tokens(user_id) WHERE revoked_at IS NULL;
CREATE INDEX idx_refresh_tokens_family ON refresh_tokens(family_id);
