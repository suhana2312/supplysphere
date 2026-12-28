DROP TRIGGER IF EXISTS trg_inventory_ledger_immutable ON inventory_ledger;
DROP FUNCTION IF EXISTS prevent_ledger_mutation();
DROP TABLE IF EXISTS stock_adjustments, inventory_ledger, stock_balances, batches CASCADE;
