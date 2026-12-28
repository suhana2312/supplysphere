import { config } from '../config/index.mjs';
import { verifyJwt } from '../utils/crypto.mjs';
import { errors } from '../utils/http.mjs';

export function authenticate(db) {
  return (req, _res, next) => {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
      return next(errors.unauthorized('Missing or malformed Bearer token'));
    }
    const token = authHeader.slice(7).trim();
    try {
      const claims = verifyJwt(token, config.jwtAccessSecret);
      if (claims.type !== 'access') {
        return next(errors.unauthorized('Invalid token type'));
      }
      const user = db.get(
        `SELECT u.id, u.email, u.full_name, u.role_code, u.plant_id, u.department_id, u.supplier_id, u.is_active,
                r.po_approval_limit, r.adjustment_approval_limit
         FROM users u
         JOIN roles r ON r.code = u.role_code
         WHERE u.id = ?`,
        [claims.sub]
      );
      if (!user || !user.is_active) {
        return next(errors.unauthorized('User account is inactive or does not exist'));
      }
      const scopes = db.all(
        'SELECT warehouse_id, access_level FROM user_warehouse_scopes WHERE user_id = ?',
        [user.id]
      );
      req.user = { ...user, warehouseScopes: scopes };
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

export function requireRoles(...allowedRoles) {
  return (req, _res, next) => {
    if (!req.user) return next(errors.unauthorized());
    if (!allowedRoles.includes(req.user.role_code)) {
      return next(errors.forbidden(`Role '${req.user.role_code}' is not permitted for this action`));
    }
    return next();
  };
}

/**
 * Resource-level authorization: checks warehouse scope for warehouse_operator.
 * finance_officer and production_planner (read) have plant-level visibility.
 */
export function assertWarehouseAccess(user, warehouseId, minLevel = 'read') {
  if (!user) throw errors.unauthorized();
  if (user.role_code === 'supplier') {
    throw errors.forbidden('Suppliers cannot access internal warehouse resources');
  }
  if (user.role_code === 'finance_officer' || user.role_code === 'procurement_officer' || user.role_code === 'quality_inspector') {
    return true;
  }
  const rank = { read: 1, operate: 2, approve: 3 };
  const scope = (user.warehouseScopes || []).find((s) => s.warehouse_id === warehouseId);
  if (!scope || (rank[scope.access_level] || 0) < (rank[minLevel] || 1)) {
    throw errors.forbidden(`No '${minLevel}' scope for warehouse ${warehouseId}`);
  }
  return true;
}

export function writeAudit(db, { req, action, entityType, entityId, beforeState = null, afterState = null }) {
  db.run(
    `INSERT INTO audit_logs (request_id, actor_id, actor_role, action, entity_type, entity_id, before_state, after_state, ip_address, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      req?.requestId || 'system',
      req?.user?.id || null,
      req?.user?.role_code || 'system',
      action,
      entityType,
      String(entityId),
      beforeState ? JSON.stringify(beforeState) : null,
      afterState ? JSON.stringify(afterState) : null,
      req?.ip || null,
      new Date().toISOString(),
    ]
  );
}
