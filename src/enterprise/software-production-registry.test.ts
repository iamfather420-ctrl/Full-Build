import assert from "node:assert/strict";
import test from "node:test";
import { SOFTWARE_ARTIFACT_KINDS } from "./software-artifact-contract.js";
import {
  SOFTWARE_PRODUCTION_TYPES,
  getSoftwareProductionType,
  validateSoftwareProductionRegistry,
} from "./software-production-registry.js";

test("production registry covers every canonical artifact kind exactly once", () => {
  const result = validateSoftwareProductionRegistry();
  assert.deepEqual(result, { valid: true, errors: [] });
  assert.deepEqual(
    SOFTWARE_PRODUCTION_TYPES.map(item => item.kind).sort(),
    [...SOFTWARE_ARTIFACT_KINDS].sort(),
  );
});

test("only web and API source-packaging builders are marked implemented", () => {
  const implemented = SOFTWARE_PRODUCTION_TYPES.filter(item => item.status === "implemented").map(item => item.kind).sort();
  assert.deepEqual(implemented, ["api_service", "web_app"]);
  for (const kind of ["mobile_app", "desktop_app", "library", "cli_tool", "automation", "data_pipeline", "firmware", "operating_system", "device_driver", "middleware", "compiler", "programming_tool", "cloud_service", "container_image"] as const) {
    assert.equal(getSoftwareProductionType(kind).status, "adapter_ready", kind);
  }
});

test("native package formats are catalogued while the actual toolchain remains unprovisioned", () => {
  const mobile = getSoftwareProductionType("mobile_app");
  assert.ok(mobile.formats.includes("apk"));
  assert.ok(mobile.formats.includes("aab"));
  assert.ok(mobile.formats.includes("ipa"));
  assert.equal(mobile.status, "adapter_ready");
});

test("every registry entry declares toolchains, an isolated environment and verification requirements", () => {
  for (const item of SOFTWARE_PRODUCTION_TYPES) {
    assert.ok(item.toolchains.length > 0, item.kind);
    assert.ok(item.executionEnvironment.length > 0, item.kind);
    assert.ok(item.verification.length > 0, item.kind);
    assert.ok(item.targets.length > 0, item.kind);
    assert.ok(item.formats.length > 0, item.kind);
  }
});
