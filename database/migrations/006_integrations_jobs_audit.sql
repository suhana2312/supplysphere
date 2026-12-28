-- Migration 006: Audit Log, Webhook Events, Background Job Queue, Downtime Events & Idempotency
-- Domain Owner: Platform Operations & Integrations (services/api & services/worker)

CREATE TABLE audit_logs (
    id                  BIGSERIAL PRIMARY KEY,
    request_id          VARCHAR(80) NOT NULL,
    actor_id            UUID NULL REFERENCES users(id),
    actor_role          VARCHAR(40) NULL,
    action              VARCHAR(80) NOT NULL,
    entity_type         VARCHAR(48) NOT NULL,
    entity_id           VARCHAR(80) NOT NULL,
    before_state        JSONB NULL,
    after_state         JSONB NULL,
    ip_address          VARCHAR(64) NULL,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE webhook_events (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    provider            VARCHAR(40) NOT NULL,
    event_id            VARCHAR(128) NOT NULL,
    event_type          VARCHAR(64) NOT NULL,
    signature_valid     BOOLEAN NOT NULL,
    payload_json        JSONB NOT NULL,
    status              VARCHAR(24) NOT NULL DEFAULT 'processed' CHECK (status IN ('received', 'processed', 'duplicate', 'failed')),
    error_message       TEXT NULL,
    received_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (provider, event_id)
);

CREATE TABLE idempotency_keys (
    key                 VARCHAR(160) PRIMARY KEY,
    scope               VARCHAR(80) NOT NULL,
    request_hash        CHAR(64) NOT NULL,
    response_status     INT NOT NULL,
    response_body       JSONB NOT NULL,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at          TIMESTAMPTZ NOT NULL
);

CREATE TABLE job_queue (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    job_type            VARCHAR(64) NOT NULL,
    idempotency_key     VARCHAR(160) NULL UNIQUE,
    payload_json        JSONB NOT NULL,
    status              VARCHAR(24) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'completed', 'failed', 'dead_letter')),
    attempts            INT NOT NULL DEFAULT 0,
    max_attempts        INT NOT NULL DEFAULT 3,
    next_run_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_error          TEXT NULL,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE downtime_events (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    work_center_id      UUID NOT NULL REFERENCES work_centers(id),
    category            VARCHAR(32) NOT NULL CHECK (category IN ('mechanical', 'electrical', 'material_shortage', 'changeover', 'quality_hold', 'planned_pm')),
    started_at          TIMESTAMPTZ NOT NULL,
    ended_at            TIMESTAMPTZ NULL,
    duration_minutes    INT NOT NULL DEFAULT 0 CHECK (duration_minutes >= 0),
    root_cause          TEXT NOT NULL DEFAULT '',
    reported_by         UUID NOT NULL REFERENCES users(id),
    CHECK (ended_at IS NULL OR ended_at >= started_at)
);

CREATE TABLE schema_migrations (
    version             VARCHAR(80) PRIMARY KEY,
    checksum            CHAR(64) NOT NULL,
    applied_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_audit_entity ON audit_logs(entity_type, entity_id, created_at DESC);
CREATE INDEX idx_audit_request ON audit_logs(request_id);
CREATE INDEX idx_jobs_poll ON job_queue(status, next_run_at) WHERE status IN ('pending', 'failed');
CREATE INDEX idx_downtime_wc ON downtime_events(work_center_id, started_at DESC);
