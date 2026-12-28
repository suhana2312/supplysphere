# SupplySphere Deployment, Security, Backup & Monitoring Guide (Assessment 14)

## Network Isolation
- In `docker-compose.prod.yml`, PostgreSQL (`5432`), Redis (`6379`), API (`4000`), Planning (`8001`), Analytics (`8002`), and Worker (`4010`) expose **zero public host ports**.
- Only **Nginx** listens on `80/443`, redirecting all HTTP traffic to HTTPS (`TLS 1.2/1.3`) with HSTS, `X-Frame-Options: DENY`, and `X-Content-Type-Options: nosniff`.
- Internal database traffic is isolated on the Docker `internal: true` network.

## Controlled Migrations Procedure
1. Capture pre-migration backup: `DATABASE_URL=... ./infra/scripts/backup.sh`
2. Validate sequence & rollback parity: `node scripts/validate_migrations.mjs`
3. Apply pending migrations inside a maintenance window / rolling release.
4. Verify `/ready` endpoints on API, Planning, Analytics, and Worker.
5. Roll back using matching `database/rollbacks/NNN_down.sql` if smoke checks fail.

## Backup & Restore Validation
```bash
# Create compressed SQL dump + SHA-256 checksum
DATABASE_URL=postgresql://... ./infra/scripts/backup.sh

# Restore to staging/recovery DB and verify table count
TARGET_DATABASE_URL=postgresql://... ./infra/scripts/restore.sh ./backups/supplysphere_<ts>.sql.gz
```

## Monitoring & Alerts
- Core API exposes Prometheus metrics at `/metrics`:
  - `supplysphere_http_requests_total`
  - `supplysphere_http_duration_p95_ms`
  - `supplysphere_http_5xx_total`
  - `supplysphere_reservation_conflicts_total`
  - `supplysphere_duplicate_receipts_blocked_total`
  - `supplysphere_webhooks_processed_total` / `supplysphere_webhooks_rejected_total`
- Alert rules are defined in [infra/prometheus/alerts.yml](../infra/prometheus/alerts.yml).

## Secret Hygiene
- `.env` is ignored via `.gitignore`.
- `assertProductionSecrets()` fails fast on startup if `NODE_ENV=production` and any secret is missing or left at placeholder text.
- CI runs `node scripts/check_secrets.mjs` on every PR and weekly.
