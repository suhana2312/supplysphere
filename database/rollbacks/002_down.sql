ALTER TABLE user_warehouse_scopes DROP CONSTRAINT IF EXISTS fk_user_wh_scope_warehouse;
ALTER TABLE users DROP CONSTRAINT IF EXISTS fk_users_supplier;
DROP TABLE IF EXISTS suppliers, items, storage_bins, warehouses, unit_conversions, units_of_measure CASCADE;
