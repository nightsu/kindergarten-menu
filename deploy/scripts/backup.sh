#!/usr/bin/env bash
# Zero-dependency online SQLite (VACUUM INTO) + uploads/ backup script for kabu-menu.
#
# Supports two modes:
#   1. Native systemd mode (default):
#      ./deploy/scripts/backup.sh
#      DATA_DIR=/opt/kabu-menu/data BACKUP_DIR=/opt/backups/kabu-menu ./deploy/scripts/backup.sh
#
#   2. Docker mode (runs backup-cli inside container or directly against host bind mount):
#      DOCKER_CONTAINER=kabu-menu BACKUP_DIR=/opt/backups/kabu-menu ./deploy/scripts/backup.sh
#
# Weekly crontab example (every Sunday at 03:30 Asia/Shanghai):
#   30 3 * * 0 /opt/kabu-menu/deploy/scripts/backup.sh >> /var/log/kabu-menu-backup.log 2>&1

set -euo pipefail

# Restrict all newly created directories/files to owner-only (0700 / 0600)
umask 077

APP_DIR="${APP_DIR:-/opt/kabu-menu}"
DATA_DIR="${DATA_DIR:-${APP_DIR}/data}"
BACKUP_DIR="${BACKUP_DIR:-/opt/backups/kabu-menu}"
BACKUP_KEEP_COUNT="${BACKUP_KEEP_COUNT:-8}"
NODE_BIN="${NODE_BIN:-$(command -v node || echo /usr/bin/node)}"
DOCKER_CONTAINER="${DOCKER_CONTAINER:-}"

mkdir -p "${BACKUP_DIR}"
chmod 700 "${BACKUP_DIR}"

if [[ -n "${DOCKER_CONTAINER}" ]]; then
  echo "[kabu-menu:backup] Running online VACUUM INTO backup via Docker container '${DOCKER_CONTAINER}'..."
  STAGE_DIR="/tmp/kabu-menu-backup-stage"
  docker exec "${DOCKER_CONTAINER}" sh -lc "
    set -eu
    if [ ! -f /app/apps/server/dist/backup-cli.js ]; then
      echo '[kabu-menu:backup] ERROR: /app/apps/server/dist/backup-cli.js not found inside container.' >&2
      exit 1
    fi
    umask 077
    rm -rf '${STAGE_DIR}'
    mkdir -p '${STAGE_DIR}'
    node /app/apps/server/dist/backup-cli.js \
      --data-dir /app/data \
      --backup-dir '${STAGE_DIR}' \
      --keep 1
  "
  SNAPSHOT_NAME="$(docker exec "${DOCKER_CONTAINER}" sh -lc "ls -1 '${STAGE_DIR}' | head -n 1")"
  if [[ -z "${SNAPSHOT_NAME}" ]]; then
    echo "[kabu-menu:backup] ERROR: Could not locate staged snapshot inside container." >&2
    exit 1
  fi
  docker cp "${DOCKER_CONTAINER}:${STAGE_DIR}/${SNAPSHOT_NAME}" "${BACKUP_DIR}/${SNAPSHOT_NAME}"
  docker exec "${DOCKER_CONTAINER}" rm -rf "${STAGE_DIR}"
  chmod 700 "${BACKUP_DIR}/${SNAPSHOT_NAME}"
  find "${BACKUP_DIR}/${SNAPSHOT_NAME}" -type d -exec chmod 700 {} +
  find "${BACKUP_DIR}/${SNAPSHOT_NAME}" -type f -exec chmod 600 {} +

  # Prune old snapshots on host beyond BACKUP_KEEP_COUNT
  mapfile -t SNAPSHOTS < <(find "${BACKUP_DIR}" -maxdepth 1 -mindepth 1 -type d -name 'kabu-menu-*' | sort)
  TOTAL="${#SNAPSHOTS[@]}"
  if (( TOTAL > BACKUP_KEEP_COUNT )); then
    PRUNE_COUNT=$(( TOTAL - BACKUP_KEEP_COUNT ))
    for (( i=0; i<PRUNE_COUNT; i++ )); do
      rm -rf "${SNAPSHOTS[$i]}"
      echo "[kabu-menu:backup] Pruned old snapshot: ${SNAPSHOTS[$i]}"
    done
  fi
  echo "[kabu-menu:backup] Docker backup complete: ${BACKUP_DIR}/${SNAPSHOT_NAME}"
  exit 0
fi

CLI_JS="${APP_DIR}/apps/server/dist/backup-cli.js"
if [[ ! -f "${CLI_JS}" ]]; then
  echo "[kabu-menu:backup] ERROR: ${CLI_JS} not found. Run 'pnpm build' first." >&2
  exit 1
fi

"${NODE_BIN}" "${CLI_JS}" \
  --data-dir "${DATA_DIR}" \
  --backup-dir "${BACKUP_DIR}" \
  --keep "${BACKUP_KEEP_COUNT}"
