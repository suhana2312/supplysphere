import { errors, roundQty } from '../utils/http.mjs';

export function convertUnit(db, qty, fromUom, toUom) {
  if (fromUom === toUom) return roundQty(qty);
  const row = db.get(
    'SELECT factor FROM unit_conversions WHERE from_unit = ? AND to_unit = ?',
    [fromUom, toUom]
  );
  if (!row) {
    throw errors.validation(`Incompatible or missing unit conversion from '${fromUom}' to '${toUom}'`);
  }
  return roundQty(Number(qty) * Number(row.factor));
}

export function requireFields(obj, fields) {
  const missing = fields.filter((f) => obj[f] === undefined || obj[f] === null || obj[f] === '');
  if (missing.length > 0) {
    throw errors.validation(`Missing required field(s): ${missing.join(', ')}`, { missing });
  }
}

export function assertPositiveNumber(val, name) {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) {
    throw errors.validation(`${name} must be a positive number`);
  }
  return n;
}
