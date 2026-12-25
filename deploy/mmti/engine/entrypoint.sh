#!/bin/sh
# Starts the dedicated MMTI Docker engine. Refuses a public or plaintext listener.
# Uses an isolated data root, runtime directory, PID, and Unix socket so it never
# takes over the SOLVEX machine's ordinary Docker daemon.
set -eu

BIND="${SOLVEX_DOCKER_BIND:?set SOLVEX_DOCKER_BIND to a private host:2376 address}"
node /opt/solvex-mmti-engine/engine-bind.mjs "$BIND"

for file in /certs/ca.pem /certs/server-cert.pem /certs/server-key.pem; do
  if [ ! -f "$file" ] || [ ! -s "$file" ]; then
    echo "Missing Docker TLS material: $file" >&2
    exit 1
  fi
done
if [ -n "$(find /certs/server-key.pem -perm /077 -print)" ]; then
  echo "Docker server private key permissions are too open" >&2
  exit 1
fi
if [ -z "${SOLVEX_ENGINE_SANDBOX_IMAGE_ALLOWLIST:-}" ]; then
  echo "SOLVEX_ENGINE_SANDBOX_IMAGE_ALLOWLIST is required" >&2
  exit 1
fi

install -d -m 0755 /run/docker/plugins
[ -d /run/solvex-mmti-engine ] || { echo "systemd runtime directory is missing" >&2; exit 1; }
[ -d /var/lib/solvex-mmti-engine ] || { echo "systemd state directory is missing" >&2; exit 1; }
node /opt/solvex-mmti-engine/authz-plugin.mjs &
plugin_pid=$!
i=0
while [ ! -S /run/docker/plugins/solvex-mmti-authz.sock ]; do
  i=$((i + 1))
  if [ "$i" -gt 50 ]; then
    echo "Authorization plugin socket did not appear" >&2
    kill "$plugin_pid" 2>/dev/null || true
    exit 1
  fi
  sleep 0.1
done

exec dockerd \
  --data-root=/var/lib/solvex-mmti-engine \
  --exec-root=/run/solvex-mmti-engine \
  --pidfile=/run/solvex-mmti-engine/docker.pid \
  --host unix:///run/solvex-mmti-engine/docker.sock \
  --host "tcp://${BIND}" \
  --tlsverify \
  --tlscacert=/certs/ca.pem \
  --tlscert=/certs/server-cert.pem \
  --tlskey=/certs/server-key.pem \
  --authorization-plugin=solvex-mmti-authz \
  --userland-proxy=false \
  --live-restore \
  --icc=false
