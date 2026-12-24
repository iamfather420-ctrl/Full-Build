#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

# SOLVEX dedicated remote Docker Engine bootstrap.
# Ubuntu 24.04 only. Run on a fresh, dedicated host as root.
# This script never enables guest execution in SOLVEX; it only provisions the
# isolated Docker API endpoint required by the separately deployed runner.

fail() { printf 'BLOCKED: %s\n' "$*" >&2; exit 1; }
need() { command -v "$1" >/dev/null 2>&1 || fail "Required command missing: $1"; }

[[ "${EUID}" -eq 0 ]] || fail "Run as root."
[[ "${SOLVEX_GUEST_ENGINE_DEDICATED:-}" == "YES" ]] || fail "Set SOLVEX_GUEST_ENGINE_DEDICATED=YES only after confirming this host is dedicated to SOLVEX guest execution."
[[ -r /etc/os-release ]] || fail "Cannot identify host operating system."
# shellcheck disable=SC1091
. /etc/os-release
[[ "${ID:-}" == "ubuntu" && "${VERSION_ID:-}" == "24.04" ]] || fail "This bootstrap supports Ubuntu 24.04 only."

: "${SOLVEX_ENGINE_ADVERTISE_HOST:?Set DNS name or IP address used by the runner to reach this host}"
: "${SOLVEX_GUEST_RUNNER_CLIENT_CIDR:?Set the narrow runner source CIDR allowed through the host firewall}"
: "${SOLVEX_GUEST_SANDBOX_IMAGE:?Set the exact sandbox image reference including @sha256:<64 hex>}"

[[ "${SOLVEX_GUEST_SANDBOX_IMAGE}" =~ @sha256:[a-f0-9]{64}$ ]] || fail "Sandbox image must be immutable and digest-pinned."
[[ "${SOLVEX_ENGINE_ADVERTISE_HOST}" =~ ^[A-Za-z0-9.-]+$ ]] || fail "Advertised host must be a DNS hostname or IPv4 address."
[[ "${SOLVEX_ENGINE_ADVERTISE_HOST}" != *..* ]] || fail "Invalid advertised hostname."
need systemctl
need openssl
need python3
need ufw
need ss
need grep
need sed
need apt-get
need install
need seq
unset DOCKER_HOST DOCKER_TLS_VERIFY DOCKER_CERT_PATH

python3 - "${SOLVEX_GUEST_RUNNER_CLIENT_CIDR}" <<'PY'
import ipaddress, sys
try:
    network = ipaddress.ip_network(sys.argv[1], strict=False)
except ValueError:
    raise SystemExit("Invalid SOLVEX_GUEST_RUNNER_CLIENT_CIDR")
if network.prefixlen == 0:
    raise SystemExit("A global /0 source range is forbidden")
PY

ufw status | grep -q '^Status: active$' || fail "UFW must already be active. Configure and verify SSH access before enabling it; this script will not change the host's default firewall policy."
if ss -ltn | grep -qE '[:.]2376[[:space:]]'; then fail "TCP 2376 is already in use."; fi

if command -v docker >/dev/null 2>&1; then
  if docker info >/dev/null 2>&1 && [[ -n "$(docker ps -aq)" ]]; then
    fail "Existing Docker containers found. Refusing to repurpose a host with existing workloads."
  fi
fi

apt-get update
DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends docker.io ca-certificates openssl ufw
systemctl disable --now docker.socket >/dev/null 2>&1 || true

install -d -m 0700 /etc/docker/solvex-certs
install -d -m 0700 /root/solvex-guest-engine
install -d -m 0700 /root/solvex-guest-engine/client
CERT_DIR=/etc/docker/solvex-certs
PKI_DIR=/root/solvex-guest-engine
CLIENT_DIR=/root/solvex-guest-engine/client

[[ ! -e "$CERT_DIR/ca.pem" && ! -e "$CERT_DIR/server-cert.pem" && ! -e "$CERT_DIR/server-key.pem" ]] || fail "Existing SOLVEX Docker certificates found; refusing to overwrite or rotate them."

openssl req -x509 -newkey rsa:4096 -sha256 -nodes -days 3650 \
  -keyout "$PKI_DIR/ca-key.pem" -out "$CERT_DIR/ca.pem" \
  -subj "/CN=SOLVEX Guest Engine CA"
chmod 0600 "$PKI_DIR/ca-key.pem"
chmod 0644 "$CERT_DIR/ca.pem"

openssl req -newkey rsa:3072 -nodes -keyout "$CERT_DIR/server-key.pem" \
  -out "$PKI_DIR/server.csr" -subj "/CN=$SOLVEX_ENGINE_ADVERTISE_HOST"
cat > "$PKI_DIR/server.ext" <<EOF
subjectAltName=DNS:$SOLVEX_ENGINE_ADVERTISE_HOST
extendedKeyUsage=serverAuth
keyUsage=digitalSignature,keyEncipherment
EOF
if [[ "$SOLVEX_ENGINE_ADVERTISE_HOST" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]]; then
  sed -i "s|DNS:$SOLVEX_ENGINE_ADVERTISE_HOST|IP:$SOLVEX_ENGINE_ADVERTISE_HOST|" "$PKI_DIR/server.ext"
fi
openssl x509 -req -in "$PKI_DIR/server.csr" -CA "$CERT_DIR/ca.pem" \
  -CAkey "$PKI_DIR/ca-key.pem" -CAcreateserial -out "$CERT_DIR/server-cert.pem" \
  -days 825 -sha256 -extfile "$PKI_DIR/server.ext"
chmod 0600 "$CERT_DIR/server-key.pem"
chmod 0644 "$CERT_DIR/server-cert.pem"

openssl req -newkey rsa:3072 -nodes -keyout "$CLIENT_DIR/key.pem" \
  -out "$PKI_DIR/client.csr" -subj "/CN=SOLVEX Guest Runner Client"
cat > "$PKI_DIR/client.ext" <<'EOF'
extendedKeyUsage=clientAuth
keyUsage=digitalSignature,keyEncipherment
EOF
openssl x509 -req -in "$PKI_DIR/client.csr" -CA "$CERT_DIR/ca.pem" \
  -CAkey "$PKI_DIR/ca-key.pem" -CAcreateserial -out "$CLIENT_DIR/cert.pem" \
  -days 365 -sha256 -extfile "$PKI_DIR/client.ext"
cp "$CERT_DIR/ca.pem" "$CLIENT_DIR/ca.pem"
chmod 0600 "$CLIENT_DIR/key.pem"
chmod 0644 "$CLIENT_DIR/cert.pem" "$CLIENT_DIR/ca.pem"

cat > /etc/docker/daemon.json <<EOF
{
  "hosts": ["unix:///var/run/docker.sock", "tcp://0.0.0.0:2376"],
  "tls": true,
  "tlsverify": true,
  "tlscacert": "$CERT_DIR/ca.pem",
  "tlscert": "$CERT_DIR/server-cert.pem",
  "tlskey": "$CERT_DIR/server-key.pem",
  "live-restore": true,
  "userland-proxy": false,
  "icc": false,
  "log-driver": "local"
}
EOF
chmod 0600 /etc/docker/daemon.json

install -d -m 0755 /etc/systemd/system/docker.service.d
cat > /etc/systemd/system/docker.service.d/solvex-engine.conf <<'EOF'
[Service]
ExecStart=
ExecStart=/usr/bin/dockerd
Restart=always
RestartSec=3
EOF

ufw allow from "$SOLVEX_GUEST_RUNNER_CLIENT_CIDR" to any port 2376 proto tcp comment 'SOLVEX guest runner mTLS'
systemctl daemon-reload
systemctl enable --now docker
systemctl restart docker

for ((attempt=1; attempt<=30; attempt++)); do
  if docker info >/dev/null 2>&1; then break; fi
  sleep 2
done
docker info >/dev/null 2>&1 || fail "Docker Engine did not become ready."
ENGINE_ID="$(docker info --format '{{.ID}}')"
[[ "$ENGINE_ID" =~ ^[A-Za-z0-9:_-]{8,128}$ ]] || fail "Docker Engine returned an invalid identity."
printf '%s\n' "$ENGINE_ID" > /etc/solvex-guest-engine-id
chmod 0644 /etc/solvex-guest-engine-id

docker pull "$SOLVEX_GUEST_SANDBOX_IMAGE"
docker image inspect "$SOLVEX_GUEST_SANDBOX_IMAGE" >/dev/null
docker image inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "$SOLVEX_GUEST_SANDBOX_IMAGE" | grep -Fxq "$SOLVEX_GUEST_SANDBOX_IMAGE" || fail "Pinned sandbox digest is not present in RepoDigests."

printf '\nSOLVEX_GUEST_ENGINE_BOOTSTRAP=PASS\n'
printf 'DOCKER_HOST=tcp://%s:2376\n' "$SOLVEX_ENGINE_ADVERTISE_HOST"
printf 'SOLVEX_GUEST_DOCKER_ENGINE_ID=%s\n' "$ENGINE_ID"
printf 'DOCKER_CERT_PATH=/secure/mount/solvex-docker-client-certs\n'
printf 'CLIENT_CERT_DIRECTORY=%s\n' "$CLIENT_DIR"
printf 'SANDBOX_IMAGE=%s\n' "$SOLVEX_GUEST_SANDBOX_IMAGE"
printf 'FIREWALL_SOURCE_CIDR=%s\n' "$SOLVEX_GUEST_RUNNER_CLIENT_CIDR"
printf 'NEXT: securely transfer client ca.pem, cert.pem, key.pem to the private runner certificate mount. Never transfer ca-key.pem or server-key.pem.\n'
