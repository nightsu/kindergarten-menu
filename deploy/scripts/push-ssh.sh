#!/usr/bin/env bash
# Registry-free offline Docker deployment for Mainland China servers (e.g., Tencent Cloud Lighthouse).
# Builds a linux/amd64 image locally and streams it over SSH via `docker save | gzip | ssh ...`.
#
# Usage:
#   ./deploy/scripts/push-ssh.sh <user@host> [remote_app_dir]
# Example:
#   ./deploy/scripts/push-ssh.sh ubuntu@<YOUR_SERVER_IP> /opt/kabu-menu

set -euo pipefail

if [[ $# -lt 1 ]]; then
  echo "Usage: $0 <user@host> [remote_app_dir]" >&2
  exit 1
fi

SSH_TARGET="$1"
REMOTE_DIR="${2:-/opt/kabu-menu}"
IMAGE_TAG="${IMAGE_TAG:-kabu-menu:latest}"
PLATFORM="${PLATFORM:-linux/amd64}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"

echo "[kabu-menu:push-ssh] Building ${IMAGE_TAG} for ${PLATFORM}..."
docker build --platform "${PLATFORM}" -t "${IMAGE_TAG}" "${REPO_ROOT}"

echo "[kabu-menu:push-ssh] Ensuring ${REMOTE_DIR} and docker-compose.yml exist on ${SSH_TARGET}..."
ssh "${SSH_TARGET}" "
  set -euo pipefail
  mkdir -p '${REMOTE_DIR}/data'
  if ! chown -R 1000:1000 '${REMOTE_DIR}/data' 2>/dev/null; then
    sudo -n chown -R 1000:1000 '${REMOTE_DIR}/data' 2>/dev/null || \
      echo '[kabu-menu:push-ssh] NOTE: Ensure ${REMOTE_DIR}/data is owned by UID:GID 1000:1000 for container USER node.' >&2
  fi
  chmod 700 '${REMOTE_DIR}/data'
"
scp "${REPO_ROOT}/docker-compose.yml" "${SSH_TARGET}:${REMOTE_DIR}/docker-compose.yml"

echo "[kabu-menu:push-ssh] Streaming compressed image over SSH (no Docker Hub / GHCR required)..."
docker save "${IMAGE_TAG}" | gzip -c | ssh "${SSH_TARGET}" "
  set -euo pipefail
  gunzip -c | docker load
  cd '${REMOTE_DIR}'
  docker compose up -d --no-build --remove-orphans
  docker compose ps
"

echo "[kabu-menu:push-ssh] Done. Verify health on server with: curl -s http://127.0.0.1:3000/api/health"
