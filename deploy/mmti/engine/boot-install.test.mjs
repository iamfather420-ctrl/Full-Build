import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("./", import.meta.url);
const installer = readFileSync(new URL("install-on-host.sh", root), "utf8");
const unit = readFileSync(new URL("solvex-mmti-engine.service", root), "utf8");
const entrypoint = readFileSync(new URL("entrypoint.sh", root), "utf8");

test("machine installer validates host configuration before enabling boot service", () => {
  assert.match(installer, /systemctl/);
  assert.match(installer, /\/etc\/solvex\/mmti-engine\.env/);
  assert.match(installer, /SOLVEX_DOCKER_BIND/);
  assert.match(installer, /SOLVEX_ENGINE_SANDBOX_IMAGE_ALLOWLIST/);
  assert.match(installer, /\/certs\/server-key\.pem/);
  assert.match(installer, /systemctl enable/);
  assert.match(installer, /systemctl restart/);
});

test("systemd starts the MMTI engine automatically on machine boot", () => {
  assert.match(unit, /WantedBy=multi-user\.target/);
  assert.match(unit, /After=network-online\.target/);
  assert.match(unit, /EnvironmentFile=\/etc\/solvex\/mmti-engine\.env/);
  assert.match(unit, /Restart=on-failure/);
});

test("MMTI daemon uses an isolated socket and data root", () => {
  assert.match(entrypoint, /--data-root=\/var\/lib\/solvex-mmti-engine/);
  assert.match(entrypoint, /--exec-root=\/run\/solvex-mmti-engine/);
  assert.match(entrypoint, /unix:\/\/\/run\/solvex-mmti-engine\/docker\.sock/);
  assert.match(entrypoint, /--authorization-plugin=solvex-mmti-authz/);
  assert.doesNotMatch(entrypoint, /unix:\/\/\/var\/run\/docker\.sock/);
});
