import assert from "node:assert/strict";
import test from "node:test";
import {
  getUniversalOperatorCatalog,
  listOperatorStatuses,
  probeOperatorStatus,
  OPERATOR_IDS,
  UNIVERSAL_OPERATORS,
} from "./universal-operator-registry.js";

test("catalog lists all nine operators", () => {
  const catalog = getUniversalOperatorCatalog({});
  assert.equal(catalog.schema, "SOLVEX_UNIVERSAL_OPERATOR_CATALOG_V1");
  assert.equal(catalog.operators.length, 9);
  assert.deepEqual(catalog.operators.map(o => o.id).sort(), [...OPERATOR_IDS].sort());
  assert.equal(catalog.physicalDeviceVerifiedAny, false);
});

test("empty env never claims worker configured or physical device", () => {
  for (const id of OPERATOR_IDS) {
    const status = probeOperatorStatus(id, {});
    assert.equal(status.physicalDeviceVerified, false);
    assert.equal(status.workerConfigured, false);
    assert.notEqual(status.availability, "WORKER_CONFIGURED");
  }
});

test("iOS reports ROUTE_AVAILABLE with missing worker env and lists blockers", () => {
  const status = probeOperatorStatus("ios", {});
  assert.equal(status.availability, "ROUTE_AVAILABLE");
  assert.ok(status.missingEnv.includes("SOLVEX_IOS_BUILDER_IMAGE"));
  assert.ok(status.blockers.includes("WORKER_ENV_INCOMPLETE"));
  assert.equal(status.adapterFamily, "ios");
});

test("iOS reports WORKER_CONFIGURED only with digest-pinned image and mTLS host", () => {
  const status = probeOperatorStatus("ios", {
    SOLVEX_IOS_BUILDER_IMAGE: "sha256:" + "a".repeat(64),
    SOLVEX_IOS_DOCKER_HOST: "tcp://macos-xcode-builder.invalid:2376",
    SOLVEX_IOS_DOCKER_TLS_VERIFY: "1",
    SOLVEX_IOS_DOCKER_CERT_PATH: "/certs/ios",
  });
  assert.equal(status.availability, "WORKER_CONFIGURED");
  assert.equal(status.workerConfigured, true);
  assert.equal(status.missingEnv.length, 0);
  assert.equal(status.physicalDeviceVerified, false);
});

test("android mirrors product-specific worker env requirements", () => {
  const missing = probeOperatorStatus("android", {});
  assert.equal(missing.availability, "ROUTE_AVAILABLE");
  assert.ok(missing.missingEnv.includes("SOLVEX_ANDROID_BUILDER_IMAGE"));

  const configured = probeOperatorStatus("android", {
    SOLVEX_ANDROID_BUILDER_IMAGE: "sha256:" + "b".repeat(64),
    SOLVEX_ANDROID_DOCKER_HOST: "tcp://android-builder.invalid:2376",
    SOLVEX_ANDROID_DOCKER_TLS_VERIFY: "1",
    SOLVEX_ANDROID_DOCKER_CERT_PATH: "/certs/android",
  });
  assert.equal(configured.availability, "WORKER_CONFIGURED");
});

test("web and containers remain SOURCE_PACKAGE_ONLY without claiming builds", () => {
  for (const id of ["web", "containers", "hardware_firmware"] as const) {
    const status = probeOperatorStatus(id, {});
    assert.equal(status.maxClaimWithoutEvidence, "SOURCE_PACKAGE_ONLY");
    assert.ok(status.blockers.includes("NO_COMPILED_ARTIFACT_RECIPE"));
  }
});

test("definitions stay aligned with operator id set", () => {
  assert.equal(UNIVERSAL_OPERATORS.length, OPERATOR_IDS.length);
  for (const def of UNIVERSAL_OPERATORS) {
    assert.ok((OPERATOR_IDS as readonly string[]).includes(def.id));
  }
});

test("listOperatorStatuses returns stable order", () => {
  const list = listOperatorStatuses({});
  assert.deepEqual(list.map(o => o.id), [...OPERATOR_IDS]);
});
