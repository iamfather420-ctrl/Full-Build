#!/bin/sh
# Install and start the SOLVEX MMTI engine as a first-class host boot service.
# Run from the checked-out Full-Build repository on the dedicated SOLVEX machine.
set -eu

ENGINE_SOURCE="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
REPO_ROOT="$(CDPATH= cd -- "$ENGINE_SOURCE/../../.." && pwd)"
CONFIG_FILE="/etc/solvex/mmti-engine.env"
INSTALL_DIR="/opt/solvex-mmti-engine"
SERVICE_NAME="solvex-mmti-engine.service"

fail() {
  echo "SOLVEX MMTI install blocked: $*" >&2
  exit 1
}

[ "$(id -u)" -eq 0 ] || fail "run this installer as root"
command -v systemctl >/dev/null 2>&1 || fail "systemd is required on the SOLVEX machine"
command -v node >/dev/null 2>&1 || fail "Node.js is required for the Docker authorization plugin"
command -v dockerd >/dev/null 2>&1 || fail "Docker Engine (dockerd) must be installed on the SOLVEX machine"
[ -f "$CONFIG_FILE" ] || fail "provision $CONFIG_FILE before enabling the engine"
[ ! -L "$CONFIG_FILE" ] || fail "$CONFIG_FILE must not be a symlink"

# The environment file is an administrator-owned root configuration file.
owner="$(stat -c '%u' "$CONFIG_FILE")"
mode="$(stat -c '%a' "$CONFIG_FILE")"
[ "$owner" = "0" ] || fail "$CONFIG_FILE must be owned by root"
case "$mode" in
  600|640|400|440) ;;
  *) fail "$CONFIG_FILE permissions must be 600, 640, 400, or 440" ;;
esac

set -a
. "$CONFIG_FILE"
set +a

[ -n "${SOLVEX_DOCKER_BIND:-}" ] || fail "SOLVEX_DOCKER_BIND is required"
[ -n "${SOLVEX_ENGINE_SANDBOX_IMAGE_ALLOWLIST:-}" ] || fail "SOLVEX_ENGINE_SANDBOX_IMAGE_ALLOWLIST is required"
node "$ENGINE_SOURCE/engine-bind.mjs" "$SOLVEX_DOCKER_BIND" || fail "engine bind must be private TLS port 2376"

for file in /certs/ca.pem /certs/server-cert.pem /certs/server-key.pem; do
  [ -s "$file" ] || fail "required TLS file is missing: $file"
done
key_mode="$(stat -c '%a' /certs/server-key.pem)"
case "$key_mode" in
  600|400) ;;
  *) fail "server private key must have mode 600 or 400" ;;
esac

install -d -m 0755 "$INSTALL_DIR"
for file in authz-policy.mjs authz-plugin.mjs engine-bind.mjs entrypoint.sh; do
  [ -f "$ENGINE_SOURCE/$file" ] || fail "engine source file missing: $file"
  install -m 0644 "$ENGINE_SOURCE/$file" "$INSTALL_DIR/$file"
done
install -m 0755 "$ENGINE_SOURCE/entrypoint.sh" "$INSTALL_DIR/entrypoint.sh"
install -m 0644 "$ENGINE_SOURCE/$SERVICE_NAME" "/etc/systemd/system/$SERVICE_NAME"

systemctl daemon-reload
systemctl enable "$SERVICE_NAME"
systemctl restart "$SERVICE_NAME"

if ! systemctl is-active --quiet "$SERVICE_NAME"; then
  systemctl --no-pager --full status "$SERVICE_NAME" >&2 || true
  fail "engine did not become active; guest execution remains blocked"
fi

echo "SOLVEX MMTI engine service installed and active."
echo "Boot persistence: enabled (multi-user.target)."
echo "Private endpoint: tcp://$SOLVEX_DOCKER_BIND"
echo "Next gate: verify engine ID, pinned sandbox, daemon authorization denials, and memory backup/restore."
