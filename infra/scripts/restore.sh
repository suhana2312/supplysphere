#!/usr/bin/env bash
set -euo pipefail

# SupplySphere PostgreSQL restore script with checksum verification & smoke check
BACKUP_FILE="${1:?Usage: ./restore.sh <path-to-backup.sql.gz>}"
: "${TARGET_DATABASE_URL:?TARGET_DATABASE_URL must be set}"

if [[ -f "${BACKUP_FILE}.sha256" ]]; then
  echo "[restore] Verifying SHA-256 checksum..."
  sha256sum -c "${BACKUP_FILE}.sha256"
fi

echo "[restore] Restoring ${BACKUP_FILE} into target database..."
gunzip -c "${BACKUP_FILE}" | psql "${TARGET_DATABASE_URL}" -v ON_ERROR_STOP=1

echo "[restore] Running post-restore integrity checks..."
psql "${TARGET_DATABASE_URL}" -c "SELECT COUNT(*) AS tables FROM information_schema.tables WHERE table_schema = 'public';"
echo "[restore] Restore complete."
