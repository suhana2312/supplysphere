import crypto from 'node:crypto';
import { createTokenPair, sha256Hex, verifyPassword } from '../utils/crypto.mjs';
import { errors } from '../utils/http.mjs';
import { requireFields } from '../utils/units.mjs';
import { writeAudit } from '../middleware/auth.mjs';

export function createAuthService(db) {
  return {
    login(body, req) {
      requireFields(body, ['email', 'password']);
      const email = String(body.email).trim().toLowerCase();
      const user = db.get(
        `SELECT u.*, r.display_name AS role_name, r.po_approval_limit, r.adjustment_approval_limit
         FROM users u JOIN roles r ON r.code = u.role_code WHERE lower(u.email) = ?`,
        [email]
      );
      if (!user || !user.is_active || !verifyPassword(String(body.password), user.password_hash)) {
        throw errors.unauthorized('Invalid email or password');
      }
      const pair = createTokenPair(user);
      const now = new Date().toISOString();
      db.run(
        `INSERT INTO refresh_tokens (id, user_id, token_hash, family_id, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [crypto.randomUUID(), user.id, pair.refreshTokenHash, pair.familyId, pair.refreshExpiresAt, now]
      );
      writeAudit(db, { req: { ...req, user }, action: 'auth.login', entityType: 'user', entityId: user.id });
      return {
        accessToken: pair.accessToken,
        refreshToken: pair.refreshToken,
        expiresIn: pair.expiresIn,
        user: {
          id: user.id,
          email: user.email,
          fullName: user.full_name,
          role: user.role_code,
          roleName: user.role_name,
          plantId: user.plant_id,
          supplierId: user.supplier_id,
          poApprovalLimit: user.po_approval_limit,
          adjustmentApprovalLimit: user.adjustment_approval_limit,
        },
      };
    },

    refresh(body) {
      requireFields(body, ['refreshToken']);
      const hash = sha256Hex(String(body.refreshToken));
      const existing = db.get('SELECT * FROM refresh_tokens WHERE token_hash = ?', [hash]);
      if (!existing) throw errors.unauthorized('Invalid refresh token');

      // Reuse detection: if an already-revoked token is replayed, revoke the entire token family
      if (existing.revoked_at) {
        db.run('UPDATE refresh_tokens SET revoked_at = ? WHERE family_id = ? AND revoked_at IS NULL', [
          new Date().toISOString(),
          existing.family_id,
        ]);
        throw errors.unauthorized('Refresh token reuse detected; session family revoked');
      }
      if (new Date(existing.expires_at).getTime() <= Date.now()) {
        throw errors.unauthorized('Refresh token expired');
      }

      const user = db.get(
        `SELECT u.*, r.display_name AS role_name, r.po_approval_limit, r.adjustment_approval_limit
         FROM users u JOIN roles r ON r.code = u.role_code WHERE u.id = ?`,
        [existing.user_id]
      );
      if (!user || !user.is_active) throw errors.unauthorized('User inactive');

      const pair = createTokenPair(user);
      const newId = crypto.randomUUID();
      const now = new Date().toISOString();
      db.run(
        `INSERT INTO refresh_tokens (id, user_id, token_hash, family_id, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [newId, user.id, pair.refreshTokenHash, existing.family_id, pair.refreshExpiresAt, now]
      );
      db.run('UPDATE refresh_tokens SET revoked_at = ?, replaced_by_id = ? WHERE id = ?', [now, newId, existing.id]);

      return {
        accessToken: pair.accessToken,
        refreshToken: pair.refreshToken,
        expiresIn: pair.expiresIn,
      };
    },

    logout(body, req) {
      if (body?.refreshToken) {
        const hash = sha256Hex(String(body.refreshToken));
        const existing = db.get('SELECT family_id FROM refresh_tokens WHERE token_hash = ?', [hash]);
        if (existing) {
          db.run('UPDATE refresh_tokens SET revoked_at = ? WHERE family_id = ? AND revoked_at IS NULL', [
            new Date().toISOString(),
            existing.family_id,
          ]);
        }
      }
      writeAudit(db, { req, action: 'auth.logout', entityType: 'user', entityId: req.user?.id || 'unknown' });
      return { loggedOut: true };
    },
  };
}
