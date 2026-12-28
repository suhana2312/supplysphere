/**
 * Deterministic synthetic seed data for SupplySphere.
 * Contains NO real PII, payments, or production credentials.
 * Demo login password for all synthetic accounts: process.env.SEED_DEMO_PASSWORD || 'Supply@2026!'
 */
import crypto from 'node:crypto';
import { hashPassword } from '../utils/crypto.mjs';

export const SEED_IDS = {
  plantA: '11111111-1111-4111-8111-111111111101',
  plantB: '11111111-1111-4111-8111-111111111102',
  deptProc: '22222222-2222-4222-8222-222222222201',
  deptProd: '22222222-2222-4222-8222-222222222202',
  deptWh: '22222222-2222-4222-8222-222222222203',
  deptQc: '22222222-2222-4222-8222-222222222204',
  deptFin: '22222222-2222-4222-8222-222222222205',
  whRaw: '33333333-3333-4333-8333-333333333301',
  whFg: '33333333-3333-4333-8333-333333333302',
  whQuar: '33333333-3333-4333-8333-333333333303',
  whPlantB: '33333333-3333-4333-8333-333333333304',
  binRawA1: '44444444-4444-4444-8444-444444444401',
  binRawA2: '44444444-4444-4444-8444-444444444402',
  binFgB1: '44444444-4444-4444-8444-444444444403',
  binQuarQ1: '44444444-4444-4444-8444-444444444404',
  supApex: '55555555-5555-4555-8555-555555555501',
  supNova: '55555555-5555-4555-8555-555555555502',
  userProc: '66666666-6666-4666-8666-666666666601',
  userSupApex: '66666666-6666-4666-8666-666666666602',
  userWh: '66666666-6666-4666-8666-666666666603',
  userPlanner: '66666666-6666-4666-8666-666666666604',
  userQc: '66666666-6666-4666-8666-666666666605',
  userFin: '66666666-6666-4666-8666-666666666606',
  userSupNova: '66666666-6666-4666-8666-666666666607',
  itemSteel: '77777777-7777-4777-8777-777777777701',
  itemBearing: '77777777-7777-4777-8777-777777777702',
  itemLubricant: '77777777-7777-4777-8777-777777777703',
  itemGearbox: '77777777-7777-4777-8777-777777777704',
  itemMotorKit: '77777777-7777-4777-8777-777777777705',
  wcCnc: '88888888-8888-4888-8888-888888888801',
  wcAssembly: '88888888-8888-4888-8888-888888888802',
  bomGearboxV1: '99999999-9999-4999-8999-999999999901',
  batchSteel1: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01',
  batchBearing1: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa02',
  batchLube1: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa03',
  balSteel1: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01',
  balBearing1: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb02',
  balLube1: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb03',
  poOpen: 'cccccccc-cccc-4ccc-8ccc-cccccccccc01',
  poLineSteel: 'dddddddd-dddd-4ddd-8ddd-dddddddddd01',
  poLineBearing: 'dddddddd-dddd-4ddd-8ddd-dddddddddd02',
};

export function seedDatabase(db) {
  const existing = db.get('SELECT COUNT(*) AS cnt FROM plants');
  if (existing && existing.cnt > 0) return;

  const now = new Date().toISOString();
  const demoPwd = process.env.SEED_DEMO_PASSWORD || 'Supply@2026!';
  const pwHash = hashPassword(demoPwd);

  // Units & conversions
  const uoms = [
    ['kg', 'Kilogram', 'mass', 1],
    ['g', 'Gram', 'mass', 0],
    ['L', 'Liter', 'volume', 1],
    ['mL', 'Milliliter', 'volume', 0],
    ['ea', 'Each', 'count', 1],
    ['box', 'Box (10 ea)', 'count', 0],
    ['m', 'Meter', 'length', 1],
  ];
  for (const u of uoms) {
    db.run('INSERT OR IGNORE INTO units_of_measure (code, name, dimension, is_base) VALUES (?, ?, ?, ?)', u);
  }
  const convs = [
    ['kg', 'g', 1000], ['g', 'kg', 0.001],
    ['L', 'mL', 1000], ['mL', 'L', 0.001],
    ['box', 'ea', 10], ['ea', 'box', 0.1],
    ['kg', 'kg', 1], ['g', 'g', 1], ['L', 'L', 1], ['mL', 'mL', 1],
    ['ea', 'ea', 1], ['box', 'box', 1], ['m', 'm', 1],
  ];
  for (const c of convs) {
    db.run('INSERT OR IGNORE INTO unit_conversions (from_unit, to_unit, factor) VALUES (?, ?, ?)', c);
  }

  // Roles with PO & stock adjustment approval limits
  const roles = [
    ['procurement_officer', 'Procurement Officer', 'Manages suppliers and purchase orders', 25000, 0],
    ['supplier', 'Supplier Portal User', 'Views and acknowledges own POs', 0, 0],
    ['warehouse_operator', 'Warehouse Operator', 'Posts receipts, bins, and dispatches', 0, 500],
    ['production_planner', 'Production Planner', 'Manages BOMs, work orders, reservations', 5000, 1000],
    ['quality_inspector', 'Quality Inspector', 'Controls batch inspections and holds', 0, 0],
    ['finance_officer', 'Finance Officer', 'High-value approvals and analytics', 500000, 100000],
  ];
  for (const r of roles) {
    db.run('INSERT OR IGNORE INTO roles (code, display_name, description, po_approval_limit, adjustment_approval_limit) VALUES (?, ?, ?, ?, ?)', r);
  }

  // Plants
  db.run('INSERT INTO plants (id, code, name, location, timezone, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)',
    [SEED_IDS.plantA, 'PLT-01', 'Apex Midwest Plant', 'Detroit, MI', 'America/Detroit', now, now]);
  db.run('INSERT INTO plants (id, code, name, location, timezone, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)',
    [SEED_IDS.plantB, 'PLT-02', 'Pacific Assembly Hub', 'Portland, OR', 'America/Los_Angeles', now, now]);

  // Departments
  const depts = [
    [SEED_IDS.deptProc, SEED_IDS.plantA, 'PROC', 'Procurement', 'CC-100'],
    [SEED_IDS.deptProd, SEED_IDS.plantA, 'PROD', 'Production', 'CC-200'],
    [SEED_IDS.deptWh, SEED_IDS.plantA, 'WH', 'Warehouse Ops', 'CC-300'],
    [SEED_IDS.deptQc, SEED_IDS.plantA, 'QC', 'Quality Assurance', 'CC-400'],
    [SEED_IDS.deptFin, SEED_IDS.plantA, 'FIN', 'Finance & Control', 'CC-500'],
  ];
  for (const d of depts) {
    db.run('INSERT INTO departments (id, plant_id, code, name, cost_center, created_at) VALUES (?, ?, ?, ?, ?, ?)', [...d, now]);
  }

  // Warehouses & Bins
  const whs = [
    [SEED_IDS.whRaw, SEED_IDS.plantA, 'WH-RAW-01', 'Main Raw Materials Store', 'raw_material'],
    [SEED_IDS.whFg, SEED_IDS.plantA, 'WH-FG-01', 'Finished Goods Dispatch Hub', 'finished_goods'],
    [SEED_IDS.whQuar, SEED_IDS.plantA, 'WH-QR-01', 'Quality Quarantine Cage', 'quarantine'],
    [SEED_IDS.whPlantB, SEED_IDS.plantB, 'WH-PLT2-01', 'Portland General Store', 'general'],
  ];
  for (const w of whs) {
    db.run('INSERT INTO warehouses (id, plant_id, code, name, type, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)', [...w, now, now]);
  }

  const bins = [
    [SEED_IDS.binRawA1, SEED_IDS.whRaw, 'RAW-A1-01', 'A', '1', '1', 5000, 0],
    [SEED_IDS.binRawA2, SEED_IDS.whRaw, 'RAW-A2-01', 'A', '2', '1', 5000, 0],
    [SEED_IDS.binFgB1, SEED_IDS.whFg, 'FG-B1-01', 'B', '1', '1', 2000, 0],
    [SEED_IDS.binQuarQ1, SEED_IDS.whQuar, 'QR-Q1-01', 'Q', '1', '1', 1000, 1],
  ];
  for (const b of bins) {
    db.run('INSERT INTO storage_bins (id, warehouse_id, code, zone, rack, level, capacity_qty, is_quarantine, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)', b);
  }

  // Suppliers
  db.run('INSERT INTO suppliers (id, code, name, contact_email, contact_phone, country, payment_terms, lead_time_days, status, rating, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [SEED_IDS.supApex, 'SUP-APEX', 'Apex Precision Metals Ltd', 'orders@apexmetals.example', '+1-555-0101', 'US', 'NET30', 5, 'active', 4.6, now, now]);
  db.run('INSERT INTO suppliers (id, code, name, contact_email, contact_phone, country, payment_terms, lead_time_days, status, rating, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [SEED_IDS.supNova, 'SUP-NOVA', 'Nova Industrial Bearings Co', 'sales@novabearings.example', '+1-555-0102', 'DE', 'NET45', 10, 'active', 4.3, now, now]);

  // Users (all 6 roles + second supplier user for cross-tenant isolation testing)
  const users = [
    [SEED_IDS.userProc, 'procurement@supplysphere.local', 'Priya Nair', 'procurement_officer', SEED_IDS.plantA, SEED_IDS.deptProc, null],
    [SEED_IDS.userSupApex, 'supplier.apex@supplysphere.local', 'Marcus Vance (Apex)', 'supplier', null, null, SEED_IDS.supApex],
    [SEED_IDS.userSupNova, 'supplier.nova@supplysphere.local', 'Elena Weber (Nova)', 'supplier', null, null, SEED_IDS.supNova],
    [SEED_IDS.userWh, 'warehouse@supplysphere.local', 'Devon Brooks', 'warehouse_operator', SEED_IDS.plantA, SEED_IDS.deptWh, null],
    [SEED_IDS.userPlanner, 'planner@supplysphere.local', 'Sonia Patel', 'production_planner', SEED_IDS.plantA, SEED_IDS.deptProd, null],
    [SEED_IDS.userQc, 'quality@supplysphere.local', 'Liam Chen', 'quality_inspector', SEED_IDS.plantA, SEED_IDS.deptQc, null],
    [SEED_IDS.userFin, 'finance@supplysphere.local', 'Hannah Reyes', 'finance_officer', SEED_IDS.plantA, SEED_IDS.deptFin, null],
  ];
  for (const u of users) {
    db.run('INSERT INTO users (id, email, full_name, password_hash, role_code, plant_id, department_id, supplier_id, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)',
      [u[0], u[1], u[2], pwHash, u[3], u[4], u[5], u[6], now, now]);
  }

  // Warehouse scopes for Plant A operators
  db.run('INSERT INTO user_warehouse_scopes (user_id, warehouse_id, access_level, granted_at) VALUES (?, ?, ?, ?)',
    [SEED_IDS.userWh, SEED_IDS.whRaw, 'operate', now]);
  db.run('INSERT INTO user_warehouse_scopes (user_id, warehouse_id, access_level, granted_at) VALUES (?, ?, ?, ?)',
    [SEED_IDS.userWh, SEED_IDS.whFg, 'operate', now]);
  db.run('INSERT INTO user_warehouse_scopes (user_id, warehouse_id, access_level, granted_at) VALUES (?, ?, ?, ?)',
    [SEED_IDS.userWh, SEED_IDS.whQuar, 'operate', now]);
  db.run('INSERT INTO user_warehouse_scopes (user_id, warehouse_id, access_level, granted_at) VALUES (?, ?, ?, ?)',
    [SEED_IDS.userPlanner, SEED_IDS.whRaw, 'read', now]);
  db.run('INSERT INTO user_warehouse_scopes (user_id, warehouse_id, access_level, granted_at) VALUES (?, ?, ?, ?)',
    [SEED_IDS.userPlanner, SEED_IDS.whFg, 'read', now]);

  // Items
  const items = [
    [SEED_IDS.itemSteel, 'RM-STL-001', 'Alloy Steel Bar 4140', 'raw_material', 'kg', 4.5, 200, 80, 5, 1, null],
    [SEED_IDS.itemBearing, 'RM-BRG-002', 'Precision Ball Bearing 6205', 'raw_material', 'ea', 8.2, 100, 40, 10, 1, null],
    [SEED_IDS.itemLubricant, 'RM-LUB-003', 'Synthetic Gear Oil ISO 220', 'raw_material', 'L', 12.0, 50, 20, 4, 1, 365],
    [SEED_IDS.itemGearbox, 'FG-GBX-100', 'Industrial Gearbox GX-100', 'finished_good', 'ea', 240.0, 25, 10, 14, 1, null],
    [SEED_IDS.itemMotorKit, 'SA-MTR-050', 'Servo Motor Sub-Assembly', 'sub_assembly', 'ea', 110.0, 15, 5, 7, 1, null],
  ];
  for (const it of items) {
    db.run('INSERT INTO items (id, sku, name, category, base_uom, unit_cost, reorder_point, safety_stock, lead_time_days, lot_tracked, shelf_life_days, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)',
      [...it, now, now]);
  }

  // Work Centers
  db.run('INSERT INTO work_centers (id, plant_id, code, name, capacity_hours_day, efficiency_pct, hourly_rate) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [SEED_IDS.wcCnc, SEED_IDS.plantA, 'WC-CNC-01', 'CNC Machining Cell 1', 16, 88, 95]);
  db.run('INSERT INTO work_centers (id, plant_id, code, name, capacity_hours_day, efficiency_pct, hourly_rate) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [SEED_IDS.wcAssembly, SEED_IDS.plantA, 'WC-ASM-01', 'Final Gearbox Assembly Line', 16, 90, 75]);

  // Active BOM: 1 Industrial Gearbox GX-100 requires:
  //   - 10 kg Alloy Steel Bar 4140 (5% scrap factor -> 10.5 kg required)
  //   - 4 ea Precision Ball Bearing 6205 (0% scrap)
  //   - 500 mL Synthetic Gear Oil (0.5 L base unit conversion!)
  db.run('INSERT INTO boms (id, bom_code, finished_item_id, version, status, output_qty, output_uom, effective_from, notes, created_by, approved_by, created_at) VALUES (?, ?, ?, 1, ?, 1, ?, ?, ?, ?, ?, ?)',
    [SEED_IDS.bomGearboxV1, 'BOM-GBX-100', SEED_IDS.itemGearbox, 'active', 'ea', '2026-01-01', 'Standard GX-100 production bill of materials', SEED_IDS.userPlanner, SEED_IDS.userFin, now]);
  db.run('INSERT INTO bom_lines (id, bom_id, line_number, component_item_id, qty_per_output, uom, scrap_factor_pct) VALUES (?, ?, 1, ?, 10, ?, 5)',
    [crypto.randomUUID(), SEED_IDS.bomGearboxV1, SEED_IDS.itemSteel, 'kg']);
  db.run('INSERT INTO bom_lines (id, bom_id, line_number, component_item_id, qty_per_output, uom, scrap_factor_pct) VALUES (?, ?, 2, ?, 4, ?, 0)',
    [crypto.randomUUID(), SEED_IDS.bomGearboxV1, SEED_IDS.itemBearing, 'ea']);
  db.run('INSERT INTO bom_lines (id, bom_id, line_number, component_item_id, qty_per_output, uom, scrap_factor_pct) VALUES (?, ?, 3, ?, 500, ?, 0)',
    [crypto.randomUUID(), SEED_IDS.bomGearboxV1, SEED_IDS.itemLubricant, 'mL']);

  // Opening released raw-material batches, balances, and immutable ledger entries
  const oldDate = new Date(Date.now() - 45 * 86400_000).toISOString();
  const batches = [
    [SEED_IDS.batchSteel1, 'LOT-STL-2026-001', SEED_IDS.itemSteel, SEED_IDS.supApex, SEED_IDS.whRaw, SEED_IDS.binRawA1, 100, 'kg', 4.5, 'released', oldDate],
    [SEED_IDS.batchBearing1, 'LOT-BRG-2026-001', SEED_IDS.itemBearing, SEED_IDS.supNova, SEED_IDS.whRaw, SEED_IDS.binRawA2, 80, 'ea', 8.2, 'released', oldDate],
    [SEED_IDS.batchLube1, 'LOT-LUB-2026-001', SEED_IDS.itemLubricant, SEED_IDS.supApex, SEED_IDS.whRaw, SEED_IDS.binRawA2, 40, 'L', 12.0, 'released', now],
  ];
  const balIds = [SEED_IDS.balSteel1, SEED_IDS.balBearing1, SEED_IDS.balLube1];
  batches.forEach((b, idx) => {
    db.run('INSERT INTO batches (id, batch_code, item_id, source_type, supplier_id, warehouse_id, bin_id, initial_qty, remaining_qty, uom, unit_cost, quality_status, received_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [b[0], b[1], b[2], 'opening_balance', b[3], b[4], b[5], b[6], b[6], b[7], b[8], b[9], b[10], b[10]]);
    db.run('INSERT INTO stock_balances (id, item_id, warehouse_id, bin_id, batch_id, on_hand_qty, reserved_qty, version, updated_at) VALUES (?, ?, ?, ?, ?, ?, 0, 1, ?)',
      [balIds[idx], b[2], b[4], b[5], b[0], b[6], b[10]]);
    db.run('INSERT INTO inventory_ledger (entry_uuid, item_id, warehouse_id, bin_id, batch_id, movement_type, qty_delta, reserved_delta, balance_after, unit_cost, reference_type, reference_id, idempotency_key, reason, actor_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?)',
      [crypto.randomUUID(), b[2], b[4], b[5], b[0], 'goods_receipt', b[6], b[6], b[8], 'opening_balance', b[1], `seed-open-${b[1]}`, 'Opening inventory balance', SEED_IDS.userWh, b[10]]);
  });

  // One approved open Purchase Order ready to receive
  const expectedDate = new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10);
  db.run('INSERT INTO purchase_orders (id, po_number, supplier_id, plant_id, warehouse_id, status, currency, total_amount, expected_date, notes, created_by, approved_by, approved_at, version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)',
    [SEED_IDS.poOpen, 'PO-2026-0001', SEED_IDS.supApex, SEED_IDS.plantA, SEED_IDS.whRaw, 'approved', 'USD', 2140.00, expectedDate, 'Replenishment batch Q1', SEED_IDS.userProc, SEED_IDS.userProc, now, now, now]);
  db.run('INSERT INTO purchase_order_lines (id, po_id, line_number, item_id, ordered_qty, received_qty, uom, unit_price) VALUES (?, ?, 1, ?, 200, 0, ?, 4.50)',
    [SEED_IDS.poLineSteel, SEED_IDS.poOpen, SEED_IDS.itemSteel, 'kg']);
  db.run('INSERT INTO purchase_order_lines (id, po_id, line_number, item_id, ordered_qty, received_qty, uom, unit_price) VALUES (?, ?, 2, ?, 150, 0, ?, 8.20)',
    [SEED_IDS.poLineBearing, SEED_IDS.poOpen, SEED_IDS.itemBearing, 'ea']);

  // One sample downtime event for analytics
  const dtStart = new Date(Date.now() - 86400_000 * 2).toISOString();
  const dtEnd = new Date(Date.now() - 86400_000 * 2 + 95 * 60_000).toISOString();
  db.run('INSERT INTO downtime_events (id, work_center_id, category, started_at, ended_at, duration_minutes, root_cause, reported_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [crypto.randomUUID(), SEED_IDS.wcCnc, 'mechanical', dtStart, dtEnd, 95, 'Spindle coolant valve replacement', SEED_IDS.userPlanner]);
}
