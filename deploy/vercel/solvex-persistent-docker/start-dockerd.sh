#!/usr/bin/env bash
set -euo pipefail

# Run this script with sudo inside the named Vercel Sandbox after every resume.
# Docker's Unix socket remains inside the Firecracker microVM; do not expose TCP.

DOCKER_DATA_ROOT="${DOCKER_DATA_ROOT:-/var/lib/docker}"
DOCKER_SOCKET="${DOCKER_SOCKET:-/var/run/docker.sock}"
DOCKER_LOG="${DOCKER_LOG:-/var/log/dockerd.log}"
DOCKER_PID_FILE="${DOCKER_PID_FILE:-/var/run/dockerd.pid}"

mkdir -p "$DOCKER_DATA_ROOT" /var/run /var/log
chmod 0700 "$DOCKER_DATA_ROOT"

if docker --host "unix://$DOCKER_SOCKET" info >/dev/null 2>&1; then
  echo "DOCKER_ENGINE=already_running"
  docker --host "unix://$DOCKER_SOCKET" info --format 'version={{.ServerVersion}} storage={{.Driver}}'
  exit 0
fi

if [[ -f "$DOCKER_PID_FILE" ]] && kill -0 "$(cat "$DOCKER_PID_FILE")" 2>/dev/null; then
  echo "DOCKER_ENGINE=starting"
else
  nohup dockerd \
    --host="unix://$DOCKER_SOCKET" \
    --data-root="$DOCKER_DATA_ROOT" \
    --storage-driver=vfs \
    --iptables=false \
    --ip6tables=false \
    --bridge=none \
    --ip-forward=false \
    --ip-masq=false \
    >"$DOCKER_LOG" 2>&1 </dev/null &
  echo "$!" >"$DOCKER_PID_FILE"
fi

for _ in $(seq 1 60); do
  if docker --host "unix://$DOCKER_SOCKET" info >/dev/null 2>&1; then
    echo "DOCKER_ENGINE=ready"
    docker --host "unix://$DOCKER_SOCKET" info --format 'version={{.ServerVersion}} storage={{.Driver}} containers={{.Containers}} images={{.Images}}'
    exit 0
  fi
  sleep 1
done

echo "DOCKER_ENGINE=failed"
tail -n 100 "$DOCKER_LOG" || true
exit 1
