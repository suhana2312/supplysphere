/**
 * Local ACID SQLite engine powered by Node.js 24 built-in `node:sqlite` (DatabaseSync).
 * Mirrors the PostgreSQL 16 schema, CHECK constraints, UNIQUE constraints, foreign keys,
 * and append-only inventory_ledger triggers.
 *
 * Concurrency: Uses an async transaction mutex (`withTx`) wrapping BEGIN IMMEDIATE ... COMMIT
 * so concurrent Promise.all reservation requests strictly serialize just like PostgreSQL
 * `SELECT ... FOR UPDATE` row locks.
 */
import { DatabaseSync } from 'node:sqlite';

const SCHEMA_SQL = `
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS plants (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  location TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'UTC',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS departments (
  id TEXT PRIMARY KEY,
  plant_id TEXT NOT NULL REFERENCES plants(id),
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  cost_center TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (plant_id, code)
);

CREATE TABLE IF NOT EXISTS roles (
  code TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  description TEXT NOT NULL,
  po_approval_limit REAL NOT NULL DEFAULT 0 CHECK (po_approval_limit >= 0),
  adjustment_approval_limit REAL NOT NULL DEFAULT 0 CHECK (adjustment_approval_limit >= 0)
);

CREATE TABLE IF NOT EXISTS units_of_measure (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  dimension TEXT NOT NULL CHECK (dimension IN ('mass','volume','count','length','area')),
  is_base INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS unit_conversions (
  from_unit TEXT NOT NULL REFERENCES units_of_measure(code),
  to_unit TEXT NOT NULL REFERENCES units_of_measure(code),
  factor REAL NOT NULL CHECK (factor > 0),
  PRIMARY KEY (from_unit, to_unit)
);

CREATE TABLE IF NOT EXISTS suppliers (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  contact_email TEXT NOT NULL,
  contact_phone TEXT NOT NULL DEFAULT '',
  country TEXT NOT NULL DEFAULT 'US',
  payment_terms TEXT NOT NULL DEFAULT 'NET30',
  lead_time_days INTEGER NOT NULL DEFAULT 7 CHECK (lead_time_days >= 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','onboarding','on_hold','inactive')),
  rating REAL NOT NULL DEFAULT 0 CHECK (rating >= 0 AND rating <= 5),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS warehouses (
  id TEXT PRIMARY KEY,
  plant_id TEXT NOT NULL REFERENCES plants(id),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('raw_material','wip','finished_goods','quarantine','general')),
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS storage_bins (
  id TEXT PRIMARY KEY,
  warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
  code TEXT NOT NULL,
  zone TEXT NOT NULL,
  rack TEXT NOT NULL,
  level TEXT NOT NULL,
  capacity_qty REAL NOT NULL CHECK (capacity_qty > 0),
  is_quarantine INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  UNIQUE (warehouse_id, code)
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role_code TEXT NOT NULL REFERENCES roles(code),
  plant_id TEXT REFERENCES plants(id),
  department_id TEXT REFERENCES departments(id),
  supplier_id TEXT REFERENCES suppliers(id),
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK ((role_code = 'supplier' AND supplier_id IS NOT NULL) OR (role_code <> 'supplier'))
);

CREATE TABLE IF NOT EXISTS user_warehouse_scopes (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  warehouse_id TEXT NOT NULL REFERENCES warehouses(id) ON DELETE CASCADE,
  access_level TEXT NOT NULL CHECK (access_level IN ('read','operate','approve')),
  granted_at TEXT NOT NULL,
  PRIMARY KEY (user_id, warehouse_id)
);

CREATE TABLE IF NOT EXISTS refresh_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  family_id TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  replaced_by_id TEXT REFERENCES refresh_tokens(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS items (
  id TEXT PRIMARY KEY,
  sku TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('raw_material','sub_assembly','finished_good','consumable','packaging')),
  base_uom TEXT NOT NULL REFERENCES units_of_measure(code),
  unit_cost REAL NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  reorder_point REAL NOT NULL DEFAULT 0 CHECK (reorder_point >= 0),
  safety_stock REAL NOT NULL DEFAULT 0 CHECK (safety_stock >= 0),
  lead_time_days INTEGER NOT NULL DEFAULT 7 CHECK (lead_time_days >= 0),
  lot_tracked INTEGER NOT NULL DEFAULT 1,
  shelf_life_days INTEGER,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS purchase_orders (
  id TEXT PRIMARY KEY,
  po_number TEXT NOT NULL UNIQUE,
  supplier_id TEXT NOT NULL REFERENCES suppliers(id),
  plant_id TEXT NOT NULL REFERENCES plants(id),
  warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending_approval','approved','acknowledged','partially_received','received','closed','cancelled')),
  currency TEXT NOT NULL DEFAULT 'USD',
  total_amount REAL NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
  expected_date TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL REFERENCES users(id),
  approved_by TEXT REFERENCES users(id),
  approved_at TEXT,
  idempotency_key TEXT UNIQUE,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS purchase_order_lines (
  id TEXT PRIMARY KEY,
  po_id TEXT NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  line_number INTEGER NOT NULL CHECK (line_number > 0),
  item_id TEXT NOT NULL REFERENCES items(id),
  ordered_qty REAL NOT NULL CHECK (ordered_qty > 0),
  received_qty REAL NOT NULL DEFAULT 0 CHECK (received_qty >= 0),
  uom TEXT NOT NULL REFERENCES units_of_measure(code),
  unit_price REAL NOT NULL CHECK (unit_price >= 0),
  UNIQUE (po_id, line_number),
  CHECK (received_qty <= ordered_qty * 1.10001)
);

CREATE TABLE IF NOT EXISTS goods_receipts (
  id TEXT PRIMARY KEY,
  grn_number TEXT NOT NULL UNIQUE,
  po_id TEXT NOT NULL REFERENCES purchase_orders(id),
  warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
  supplier_delivery_ref TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'posted' CHECK (status IN ('draft','posted','quarantined','reversed')),
  received_by TEXT NOT NULL REFERENCES users(id),
  received_at TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  notes TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS goods_receipt_lines (
  id TEXT PRIMARY KEY,
  grn_id TEXT NOT NULL REFERENCES goods_receipts(id) ON DELETE CASCADE,
  po_line_id TEXT NOT NULL REFERENCES purchase_order_lines(id),
  item_id TEXT NOT NULL REFERENCES items(id),
  bin_id TEXT NOT NULL REFERENCES storage_bins(id),
  batch_code TEXT NOT NULL,
  received_qty REAL NOT NULL CHECK (received_qty > 0),
  uom TEXT NOT NULL REFERENCES units_of_measure(code),
  base_qty REAL NOT NULL CHECK (base_qty > 0),
  unit_cost REAL NOT NULL CHECK (unit_cost >= 0),
  manufacture_date TEXT,
  expiry_date TEXT
);

CREATE TABLE IF NOT EXISTS batches (
  id TEXT PRIMARY KEY,
  batch_code TEXT NOT NULL UNIQUE,
  item_id TEXT NOT NULL REFERENCES items(id),
  source_type TEXT NOT NULL CHECK (source_type IN ('purchase_receipt','production_output','opening_balance')),
  source_ref_id TEXT,
  supplier_id TEXT REFERENCES suppliers(id),
  warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
  bin_id TEXT NOT NULL REFERENCES storage_bins(id),
  initial_qty REAL NOT NULL CHECK (initial_qty >= 0),
  remaining_qty REAL NOT NULL CHECK (remaining_qty >= 0 AND remaining_qty <= initial_qty + 0.0001),
  uom TEXT NOT NULL REFERENCES units_of_measure(code),
  unit_cost REAL NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  quality_status TEXT NOT NULL DEFAULT 'pending' CHECK (quality_status IN ('pending','released','hold','quarantine','rejected')),
  manufacture_date TEXT,
  expiry_date TEXT,
  received_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS stock_balances (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES items(id),
  warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
  bin_id TEXT NOT NULL REFERENCES storage_bins(id),
  batch_id TEXT NOT NULL REFERENCES batches(id),
  on_hand_qty REAL NOT NULL DEFAULT 0 CHECK (on_hand_qty >= 0),
  reserved_qty REAL NOT NULL DEFAULT 0 CHECK (reserved_qty >= 0),
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  UNIQUE (item_id, warehouse_id, bin_id, batch_id),
  CHECK (reserved_qty <= on_hand_qty + 0.0001)
);

CREATE TABLE IF NOT EXISTS inventory_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_uuid TEXT NOT NULL UNIQUE,
  item_id TEXT NOT NULL REFERENCES items(id),
  warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
  bin_id TEXT NOT NULL REFERENCES storage_bins(id),
  batch_id TEXT NOT NULL REFERENCES batches(id),
  movement_type TEXT NOT NULL CHECK (movement_type IN (
    'goods_receipt','reservation_hold','reservation_release',
    'production_issue','production_output','production_scrap',
    'quality_hold','quality_release','quality_reject',
    'transfer_in','transfer_out','adjustment_in','adjustment_out',
    'dispatch_out','receipt_reversal'
  )),
  qty_delta REAL NOT NULL,
  reserved_delta REAL NOT NULL DEFAULT 0,
  balance_after REAL NOT NULL CHECK (balance_after >= 0),
  unit_cost REAL NOT NULL DEFAULT 0,
  reference_type TEXT NOT NULL,
  reference_id TEXT NOT NULL,
  idempotency_key TEXT UNIQUE,
  reason TEXT NOT NULL DEFAULT '',
  actor_id TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE TRIGGER IF NOT EXISTS trg_ledger_no_update
BEFORE UPDATE ON inventory_ledger
BEGIN
  SELECT RAISE(ABORT, 'inventory_ledger is append-only; UPDATE forbidden');
END;

CREATE TRIGGER IF NOT EXISTS trg_ledger_no_delete
BEFORE DELETE ON inventory_ledger
BEGIN
  SELECT RAISE(ABORT, 'inventory_ledger is append-only; DELETE forbidden');
END;

CREATE TABLE IF NOT EXISTS stock_adjustments (
  id TEXT PRIMARY KEY,
  adjustment_number TEXT NOT NULL UNIQUE,
  item_id TEXT NOT NULL REFERENCES items(id),
  warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
  bin_id TEXT NOT NULL REFERENCES storage_bins(id),
  batch_id TEXT NOT NULL REFERENCES batches(id),
  qty_delta REAL NOT NULL CHECK (qty_delta <> 0),
  estimated_value REAL NOT NULL DEFAULT 0,
  reason_code TEXT NOT NULL CHECK (reason_code IN ('cycle_count','damage','shrinkage','found_stock','expired','reconciliation')),
  justification TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending_approval' CHECK (status IN ('pending_approval','approved','rejected')),
  requested_by TEXT NOT NULL REFERENCES users(id),
  approved_by TEXT REFERENCES users(id),
  idempotency_key TEXT UNIQUE,
  created_at TEXT NOT NULL,
  resolved_at TEXT
);

CREATE TABLE IF NOT EXISTS boms (
  id TEXT PRIMARY KEY,
  bom_code TEXT NOT NULL,
  finished_item_id TEXT NOT NULL REFERENCES items(id),
  version INTEGER NOT NULL CHECK (version > 0),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','superseded','archived')),
  output_qty REAL NOT NULL DEFAULT 1 CHECK (output_qty > 0),
  output_uom TEXT NOT NULL REFERENCES units_of_measure(code),
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  notes TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL REFERENCES users(id),
  approved_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  UNIQUE (bom_code, version)
);

CREATE TABLE IF NOT EXISTS bom_lines (
  id TEXT PRIMARY KEY,
  bom_id TEXT NOT NULL REFERENCES boms(id) ON DELETE CASCADE,
  line_number INTEGER NOT NULL CHECK (line_number > 0),
  component_item_id TEXT NOT NULL REFERENCES items(id),
  qty_per_output REAL NOT NULL CHECK (qty_per_output > 0),
  uom TEXT NOT NULL REFERENCES units_of_measure(code),
  scrap_factor_pct REAL NOT NULL DEFAULT 0 CHECK (scrap_factor_pct >= 0 AND scrap_factor_pct < 100),
  UNIQUE (bom_id, line_number)
);

CREATE TABLE IF NOT EXISTS work_centers (
  id TEXT PRIMARY KEY,
  plant_id TEXT NOT NULL REFERENCES plants(id),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  capacity_hours_day REAL NOT NULL DEFAULT 16 CHECK (capacity_hours_day > 0),
  efficiency_pct REAL NOT NULL DEFAULT 85 CHECK (efficiency_pct > 0 AND efficiency_pct <= 100),
  hourly_rate REAL NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS work_orders (
  id TEXT PRIMARY KEY,
  wo_number TEXT NOT NULL UNIQUE,
  plant_id TEXT NOT NULL REFERENCES plants(id),
  work_center_id TEXT NOT NULL REFERENCES work_centers(id),
  warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
  finished_item_id TEXT NOT NULL REFERENCES items(id),
  bom_id TEXT NOT NULL REFERENCES boms(id),
  planned_qty REAL NOT NULL CHECK (planned_qty > 0),
  produced_qty REAL NOT NULL DEFAULT 0 CHECK (produced_qty >= 0),
  scrap_qty REAL NOT NULL DEFAULT 0 CHECK (scrap_qty >= 0),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','planned','reserved','released','in_progress','completed','quality_hold','closed','cancelled')),
  priority INTEGER NOT NULL DEFAULT 3 CHECK (priority BETWEEN 1 AND 5),
  scheduled_start TEXT NOT NULL,
  scheduled_end TEXT NOT NULL,
  actual_start TEXT,
  actual_end TEXT,
  output_batch_id TEXT REFERENCES batches(id),
  created_by TEXT NOT NULL REFERENCES users(id),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS material_reservations (
  id TEXT PRIMARY KEY,
  work_order_id TEXT NOT NULL REFERENCES work_orders(id),
  item_id TEXT NOT NULL REFERENCES items(id),
  stock_balance_id TEXT NOT NULL REFERENCES stock_balances(id),
  batch_id TEXT NOT NULL REFERENCES batches(id),
  reserved_qty REAL NOT NULL CHECK (reserved_qty > 0),
  consumed_qty REAL NOT NULL DEFAULT 0 CHECK (consumed_qty >= 0 AND consumed_qty <= reserved_qty + 0.0001),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','partially_consumed','consumed','released')),
  idempotency_key TEXT UNIQUE,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS batch_genealogy (
  id TEXT PRIMARY KEY,
  parent_batch_id TEXT NOT NULL REFERENCES batches(id),
  child_batch_id TEXT NOT NULL REFERENCES batches(id),
  work_order_id TEXT NOT NULL REFERENCES work_orders(id),
  consumed_qty REAL NOT NULL CHECK (consumed_qty > 0),
  created_at TEXT NOT NULL,
  UNIQUE (parent_batch_id, child_batch_id, work_order_id)
);

CREATE TABLE IF NOT EXISTS quality_inspections (
  id TEXT PRIMARY KEY,
  inspection_number TEXT NOT NULL UNIQUE,
  batch_id TEXT NOT NULL REFERENCES batches(id),
  item_id TEXT NOT NULL REFERENCES items(id),
  inspection_type TEXT NOT NULL CHECK (inspection_type IN ('incoming','in_process','final')),
  reference_type TEXT NOT NULL,
  reference_id TEXT,
  inspector_id TEXT NOT NULL REFERENCES users(id),
  sample_size INTEGER NOT NULL CHECK (sample_size > 0),
  defect_count INTEGER NOT NULL DEFAULT 0 CHECK (defect_count >= 0 AND defect_count <= sample_size),
  disposition TEXT NOT NULL CHECK (disposition IN ('pending','passed','hold','quarantine','rejected')),
  measurements_json TEXT NOT NULL DEFAULT '{}',
  notes TEXT NOT NULL DEFAULT '',
  inspected_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS dispatches (
  id TEXT PRIMARY KEY,
  dispatch_number TEXT NOT NULL UNIQUE,
  customer_name TEXT NOT NULL,
  destination TEXT NOT NULL,
  warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
  carrier_code TEXT NOT NULL DEFAULT 'MOCK_CARRIER',
  tracking_number TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','ready','shipped','delivered','cancelled')),
  created_by TEXT NOT NULL REFERENCES users(id),
  shipped_at TEXT,
  delivered_at TEXT,
  idempotency_key TEXT UNIQUE,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS dispatch_lines (
  id TEXT PRIMARY KEY,
  dispatch_id TEXT NOT NULL REFERENCES dispatches(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES items(id),
  batch_id TEXT NOT NULL REFERENCES batches(id),
  bin_id TEXT NOT NULL REFERENCES storage_bins(id),
  qty REAL NOT NULL CHECK (qty > 0),
  uom TEXT NOT NULL REFERENCES units_of_measure(code)
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id TEXT NOT NULL,
  actor_id TEXT REFERENCES users(id),
  actor_role TEXT,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  before_state TEXT,
  after_state TEXT,
  ip_address TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS webhook_events (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  signature_valid INTEGER NOT NULL,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'processed' CHECK (status IN ('received','processed','duplicate','failed')),
  error_message TEXT,
  received_at TEXT NOT NULL,
  UNIQUE (provider, event_id)
);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  key TEXT PRIMARY KEY,
  scope TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  response_status INTEGER NOT NULL,
  response_body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS job_queue (
  id TEXT PRIMARY KEY,
  job_type TEXT NOT NULL,
  idempotency_key TEXT UNIQUE,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','completed','failed','dead_letter')),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  next_run_at TEXT NOT NULL,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS downtime_events (
  id TEXT PRIMARY KEY,
  work_center_id TEXT NOT NULL REFERENCES work_centers(id),
  category TEXT NOT NULL CHECK (category IN ('mechanical','electrical','material_shortage','changeover','quality_hold','planned_pm')),
  started_at TEXT NOT NULL,
  ended_at TEXT,
  duration_minutes INTEGER NOT NULL DEFAULT 0 CHECK (duration_minutes >= 0),
  root_cause TEXT NOT NULL DEFAULT '',
  reported_by TEXT NOT NULL REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_stock_balances_item_wh ON stock_balances(item_id, warehouse_id);
CREATE INDEX IF NOT EXISTS idx_ledger_item_time ON inventory_ledger(item_id, created_at);
CREATE INDEX IF NOT EXISTS idx_ledger_batch ON inventory_ledger(batch_id);
CREATE INDEX IF NOT EXISTS idx_po_supplier_status ON purchase_orders(supplier_id, status);
CREATE INDEX IF NOT EXISTS idx_wo_status ON work_orders(status);
CREATE INDEX IF NOT EXISTS idx_genealogy_child ON batch_genealogy(child_batch_id);
CREATE INDEX IF NOT EXISTS idx_genealogy_parent ON batch_genealogy(parent_batch_id);
CREATE INDEX IF NOT EXISTS idx_jobs_poll ON job_queue(status, next_run_at);
`;

export function createSqliteDatabase(filename = ':memory:') {
  const db = new DatabaseSync(filename);
  db.exec(SCHEMA_SQL);

  // Async mutex to guarantee strictly serialized write transactions (matching PG row locking)
  let lockChain = Promise.resolve();

  const adapter = {
    driver: 'sqlite',
    raw: db,

    all(sql, params = []) {
      const stmt = db.prepare(sql);
      return stmt.all(...params);
    },

    get(sql, params = []) {
      const stmt = db.prepare(sql);
      return stmt.get(...params) ?? null;
    },

    run(sql, params = []) {
      const stmt = db.prepare(sql);
      return stmt.run(...params);
    },

    async transaction(fn) {
      let release;
      const prev = lockChain;
      lockChain = new Promise((res) => {
        release = res;
      });
      await prev;
      try {
        db.exec('BEGIN IMMEDIATE');
        const out = await fn(adapter);
        db.exec('COMMIT');
        return out;
      } catch (err) {
        try {
          db.exec('ROLLBACK');
        } catch {
          // ignore if already rolled back
        }
        throw err;
      } finally {
        release();
      }
    },

    async ping() {
      db.prepare('SELECT 1 AS ok').get();
      return true;
    },

    async close() {
      db.close();
    },
  };

  return adapter;
}
