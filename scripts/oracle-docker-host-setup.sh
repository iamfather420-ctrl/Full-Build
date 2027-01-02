#!/usr/bin/env bash
# SOLVEX Stage 6 remote Docker host — Oracle Cloud Always Free (ARM Ampere A1, Ubuntu 24.04 aarch64).
# Run ONCE on the Oracle VM as root:
#   sudo bash oracle-docker-host-setup.sh <public-ip-or-hostname> [NODE_BASE_IMAGE]
# Default NODE_BASE_IMAGE is digest-pinned Node 26 LTS (multi-arch; arm64 selected on Oracle):
#   node:26-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214
# Result: dockerd on tcp://0.0.0.0:2376 with mutual TLS ONLY (2375 never opened),
# client bundle in /root/solvex-docker-client/{ca,cert,key}.pem, sandbox image built, pushed to
# GHCR, and the real registry RepoDigest printed. Requires GHCR_TOKEN (write:packages) +
# GHCR_USER (default iamfather420-ctrl) unless SKIP_PUSH=1 with
# PREPUSHED_SANDBOX_IMAGE=ghcr.io/iamfather420-ctrl/solvex-sandbox@sha256:<manifest-digest>.
# Idempotent: existing certs are reused, never silently rotated (FORCE_REGEN_CERTS=1 to rotate).
set -euo pipefail

HOST="${1:?usage: $0 <public-ip-or-hostname> [NODE_BASE_IMAGE]}"
NODE_BASE_IMAGE="${2:-${NODE_BASE_IMAGE:-node:26-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214}}"
case "$NODE_BASE_IMAGE" in *@sha256:[a-f0-9][a-f0-9]*) ;; *) echo "NODE_BASE_IMAGE must be pinned by sha256 digest" >&2; exit 1;; esac
[ "$(id -u)" = 0 ] || { echo "run as root (sudo)" >&2; exit 1; }
echo "arch: $(uname -m) (expect aarch64 on Oracle A1)"

apt-get update
apt-get install -y --no-install-recommends docker.io docker-buildx openssl ufw git ca-certificates curl

TLS=/etc/docker/tls; BUNDLE=/root/solvex-docker-client
mkdir -p "$TLS" "$BUNDLE"; chmod 700 "$BUNDLE"; cd "$TLS"

if [ "${FORCE_REGEN_CERTS:-0}" = 1 ] && [ -f ca.pem ]; then
  ts=$(date +%Y%m%d%H%M%S); mkdir -p "backup-$ts"; cp -a ./*.pem "backup-$ts/" 2>/dev/null || true
  rm -f ca.pem ca-key.pem server-cert.pem server-key.pem cert.pem key.pem
  echo "WARNING: certs rotated; redeploy client bundle to the worker or Stage 6 will BLOCK."
fi
if [ -f ca.pem ] && [ -f server-cert.pem ] && [ -f cert.pem ]; then
  echo "Reusing existing TLS certs (no rotation)."
elif [ -f ca.pem ] || [ -f server-cert.pem ] || [ -f cert.pem ]; then
  echo "Partial cert set in $TLS — aborting (fail-closed). Inspect or FORCE_REGEN_CERTS=1." >&2; exit 1
else
  SAN=""
  case "$HOST" in *[!0-9.]*) SAN="DNS:$HOST";; *) SAN="IP:$HOST";; esac
  [ -n "${PUBLIC_IP:-}" ] && SAN="$SAN,IP:$PUBLIC_IP"
  [ -n "${PUBLIC_DNS:-}" ] && SAN="$SAN,DNS:$PUBLIC_DNS"
  openssl genrsa -out ca-key.pem 4096
  openssl req -new -x509 -days 825 -key ca-key.pem -sha256 -out ca.pem \
    -subj "/CN=solvex-docker-ca" -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign"
  openssl genrsa -out server-key.pem 4096
  openssl req -new -key server-key.pem -out server.csr -subj "/CN=$HOST"
  printf "subjectAltName=%s\nextendedKeyUsage=serverAuth\n" "$SAN" > server-ext.cnf
  openssl x509 -req -days 825 -sha256 -in server.csr -CA ca.pem -CAkey ca-key.pem -CAcreateserial \
    -out server-cert.pem -extfile server-ext.cnf
  openssl genrsa -out key.pem 4096
  openssl req -new -key key.pem -out client.csr -subj "/CN=solvex-worker"
  printf "extendedKeyUsage=clientAuth\n" > client-ext.cnf
  openssl x509 -req -days 825 -sha256 -in client.csr -CA ca.pem -CAkey ca-key.pem -CAcreateserial \
    -out cert.pem -extfile client-ext.cnf
  rm -f server.csr client.csr server-ext.cnf client-ext.cnf ca.srl
fi
chmod 400 ca-key.pem server-key.pem key.pem; chmod 444 ca.pem server-cert.pem cert.pem
cp ca.pem cert.pem key.pem "$BUNDLE/"; chmod 400 "$BUNDLE/key.pem"
openssl verify -CAfile ca.pem -purpose sslserver server-cert.pem
openssl verify -CAfile ca.pem -purpose sslclient cert.pem

if [ -f /etc/docker/daemon.json ] && grep -qE '"hosts"|"tls' /etc/docker/daemon.json; then
  echo "/etc/docker/daemon.json sets hosts/tls — remove those keys first (fail-closed)." >&2; exit 1
fi
mkdir -p /etc/systemd/system/docker.service.d
cat > /etc/systemd/system/docker.service.d/override.conf <<'EOF'
[Service]
ExecStart=
ExecStart=/usr/bin/dockerd -H unix:///var/run/docker.sock -H tcp://0.0.0.0:2376 --tlsverify --tlscacert=/etc/docker/tls/ca.pem --tlscert=/etc/docker/tls/server-cert.pem --tlskey=/etc/docker/tls/server-key.pem
EOF
systemctl daemon-reload; systemctl enable docker; systemctl restart docker

# Firewall: SSH first (no lockout), then 2376 only.
# ALSO REQUIRED in OCI console: VCN Security List / NSG ingress TCP 2376
# (restrict source to Render worker egress /32s if you can pin them).
ufw allow OpenSSH; ufw allow 2376/tcp; ufw --force enable

# Keepalive vs Oracle idle reclamation (7-day CPU/mem/net <20% may reclaim Always Free).
cat > /usr/local/bin/solvex-keepalive.sh <<'EOF'
#!/bin/sh
exec 9>/tmp/solvex-keepalive.lock; flock -n 9 || exit 0
docker version >/dev/null 2>&1 || systemctl restart docker
nice -n 19 timeout 180 sh -c 'while :; do echo solvex | sha256sum >/dev/null; done' || true
EOF
chmod +x /usr/local/bin/solvex-keepalive.sh
printf '17 * * * * root /usr/local/bin/solvex-keepalive.sh >>/var/log/solvex-keepalive.log 2>&1\n' > /etc/cron.d/solvex-keepalive

# Build the Stage 6 sandbox image, push to GHCR, pin by real registry RepoDigest.
# A locally built image has NO RepoDigests entry; its config ID ({{.Id}}) is NOT a
# manifest digest and name@sha256:<config-id> does not resolve. Never emit it.
# SKIP_PUSH=1 is allowed only with an explicit pre-pushed digest reference:
#   PREPUSHED_SANDBOX_IMAGE=ghcr.io/iamfather420-ctrl/solvex-sandbox@sha256:<64hex>
GHCR_IMAGE="${GHCR_IMAGE:-ghcr.io/iamfather420-ctrl/solvex-sandbox}"
SANDBOX_IMAGE_REF=""
if [ "${SKIP_PUSH:-0}" = 1 ]; then
  case "${PREPUSHED_SANDBOX_IMAGE:-}" in
    "$GHCR_IMAGE"@sha256:[a-f0-9][a-f0-9]*) SANDBOX_IMAGE_REF="$PREPUSHED_SANDBOX_IMAGE";;
    *) echo "SKIP_PUSH=1 requires PREPUSHED_SANDBOX_IMAGE=$GHCR_IMAGE@sha256:<manifest-digest> (fail-closed)" >&2; exit 1;;
  esac
  docker pull "$SANDBOX_IMAGE_REF"
  docker image inspect "$SANDBOX_IMAGE_REF" --format 'arch={{.Architecture}} entrypoint={{.Config.Entrypoint}} user={{.Config.User}}'
elif [ "${SKIP_BUILD:-0}" != 1 ]; then
  SRC="${FULL_BUILD_DIR:-/opt/Full-Build}"
  if [ ! -d "$SRC/.git" ]; then git clone https://github.com/iamfather420-ctrl/Full-Build.git "$SRC";
  elif [ -z "$(git -C "$SRC" status --porcelain)" ]; then git -C "$SRC" pull --ff-only || true; fi
  grep -q NODE_BASE_IMAGE "$SRC/sandbox/Dockerfile" && grep -q verify-source "$SRC/sandbox/Dockerfile" \
    || { echo "sandbox/Dockerfile sanity check failed" >&2; exit 1; }
  [ -n "${GHCR_TOKEN:-}" ] || { echo "GHCR_TOKEN (write:packages) required to push sandbox image; or SKIP_PUSH=1 + PREPUSHED_SANDBOX_IMAGE (fail-closed)" >&2; exit 1; }
  GHCR_TAG="${GHCR_TAG:-stage6-$(git -C "$SRC" rev-parse --short=12 HEAD 2>/dev/null || date +%Y%m%d%H%M%S)}"
  docker build --provenance=false --sbom=false \
    --build-arg NODE_BASE_IMAGE="$NODE_BASE_IMAGE" \
    -f "$SRC/sandbox/Dockerfile" -t "$GHCR_IMAGE:$GHCR_TAG" "$SRC/sandbox"
  docker image inspect "$GHCR_IMAGE:$GHCR_TAG" --format 'arch={{.Architecture}} entrypoint={{.Config.Entrypoint}} user={{.Config.User}}'
  printf '%s' "$GHCR_TOKEN" | docker login ghcr.io -u "${GHCR_USER:-iamfather420-ctrl}" --password-stdin
  docker push "$GHCR_IMAGE:$GHCR_TAG"
  REPO_DIGEST=$(docker image inspect "$GHCR_IMAGE:$GHCR_TAG" --format '{{range .RepoDigests}}{{println .}}{{end}}' \
    | awk -v prefix="$GHCR_IMAGE@" 'index($0,prefix)==1 { sub(prefix,""); print; exit }')
  case "$REPO_DIGEST" in sha256:[a-f0-9][a-f0-9]*) ;; *) echo "Could not extract GHCR RepoDigest after push (fail-closed; config ID is not a substitute)" >&2; exit 1;; esac
  [ "${#REPO_DIGEST}" = 71 ] || { echo "RepoDigest malformed: $REPO_DIGEST" >&2; exit 1; }
  SANDBOX_IMAGE_REF="$GHCR_IMAGE@$REPO_DIGEST"
  # Verify the exact digest reference resolves/pulls on this host.
  docker pull "$SANDBOX_IMAGE_REF"
  docker image inspect "$SANDBOX_IMAGE_REF" --format 'verified arch={{.Architecture}} digest={{index .RepoDigests 0}}'
  docker logout ghcr.io >/dev/null 2>&1 || true
else
  echo "SKIP_BUILD=1 without SKIP_PUSH/PREPUSHED_SANDBOX_IMAGE: no digest-pinned image (fail-closed)" >&2; exit 1
fi

cat <<EOF

=== SOLVEX Docker host ready ===
Client bundle (transfer securely, e.g. scp; never paste key contents in chat):
  $BUNDLE/{ca,cert,key}.pem
Render enterprise worker env (certs via secret files, no secret values here):
  DOCKER_HOST=tcp://$HOST:2376
  DOCKER_TLS_VERIFY=1
  DOCKER_CERT_PATH=<dir containing ca.pem cert.pem key.pem>
  SOLVEX_SANDBOX_IMAGE=$SANDBOX_IMAGE_REF
Verify (positive, must succeed):
  DOCKER_HOST=tcp://$HOST:2376 DOCKER_TLS_VERIFY=1 DOCKER_CERT_PATH=$BUNDLE docker version
Verify (negative, both must FAIL):
  DOCKER_HOST=tcp://$HOST:2376 docker version
  curl -v http://$HOST:2375/version
Sandbox smoke test (receipt accepted=true, cgroup fields populated on a real Docker host):
  printf 'const x: number = 41; console.log(x+1);\\n' | docker run -i --rm --network=none --read-only \\
    --memory 268435456 --memory-swap 268435456 --cpus 1 --pids-limit 64 --user 65534:65534 \\
    --cap-drop=ALL --security-opt=no-new-privileges --tmpfs /tmp:rw,noexec,nosuid,nodev,size=16m \\
    --pull=never $SANDBOX_IMAGE_REF /opt/solvex-sandbox/verify-source.mjs
Certs expire in 825 days; rotation = FORCE_REGEN_CERTS=1 + redeploy bundle.
EOF
