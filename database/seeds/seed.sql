-- SupplySphere Seed Data (PostgreSQL) — Synthetic data ONLY (no real PII or credentials)
-- Password hashes below are placeholders replaced at runtime by the seed runner script.

INSERT INTO units_of_measure (code, name, dimension, is_base) VALUES
  ('kg', 'Kilogram', 'mass', TRUE),
  ('g', 'Gram', 'mass', FALSE),
  ('L', 'Liter', 'volume', TRUE),
  ('mL', 'Milliliter', 'volume', FALSE),
  ('ea', 'Each', 'count', TRUE),
  ('box', 'Box (10 ea)', 'count', FALSE),
  ('m', 'Meter', 'length', TRUE)
ON CONFLICT (code) DO NOTHING;

INSERT INTO unit_conversions (from_unit, to_unit, factor) VALUES
  ('kg', 'g', 1000.0), ('g', 'kg', 0.001),
  ('L', 'mL', 1000.0), ('mL', 'L', 0.001),
  ('box', 'ea', 10.0), ('ea', 'box', 0.1),
  ('kg', 'kg', 1.0), ('g', 'g', 1.0), ('L', 'L', 1.0), ('mL', 'mL', 1.0), ('ea', 'ea', 1.0), ('box', 'box', 1.0), ('m', 'm', 1.0)
ON CONFLICT (from_unit, to_unit) DO NOTHING;

INSERT INTO roles (code, display_name, description, po_approval_limit, adjustment_approval_limit) VALUES
  ('procurement_officer', 'Procurement Officer', 'Manages suppliers, POs, and supplier negotiations', 25000.00, 0.00),
  ('supplier', 'Supplier Portal User', 'Views and acknowledges own POs and submits ASNs', 0.00, 0.00),
  ('warehouse_operator', 'Warehouse Operator', 'Posts goods receipts, manages bins, executes dispatch', 0.00, 500.00),
  ('production_planner', 'Production Planner', 'Maintains BOMs, schedules work orders, reserves stock', 5000.00, 1000.00),
  ('quality_inspector', 'Quality Inspector', 'Performs inspections and controls batch hold/release', 0.00, 0.00),
  ('finance_officer', 'Finance Officer', 'Approves high-value POs, stock adjustments, executive analytics', 500000.00, 100000.00)
ON CONFLICT (code) DO NOTHING;
