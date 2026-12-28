#!/usr/bin/env bash
set -euo pipefail

# SupplySphere PostgreSQL backup script with SHA-256 checksum verification
BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="${BACKUP_DIR}/supplysphere_${TIMESTAMP}.sql.gz"

mkdir -p "${BACKUP_DIR}"
: "${DATABASE_URL:?DATABASE_URL must be set}"

echo "[backup] Dumping PostgreSQL database to ${OUT_FILE}..."
pg_dump --no-owner --no-privileges --clean --if-exists "${DATABASE_URL}" | gzip > "${OUT_FILE}"
sha256sum "${OUT_FILE}" > "${OUT_FILE}.sha256"

echo "[backup] Pruning backups older than ${RETENTION_DAYS} days..."
find "${BACKUP_DIR}" -name "supplysphere_*.sql.gz*" -mtime +"${RETENTION_DAYS}" -delete
echo "[backup] Completed successfully: ${OUT_FILE}"
