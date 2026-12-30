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

test("registry distinguishes source packaging, product-specific paths and actual adapter routes", () => {
  const sourcePackaging = SOFTWARE_PRODUCTION_TYPES.filter(item => item.status === "source_packaging_only").map(item => item.kind).sort();
  assert.deepEqual(sourcePackaging, []);
  assert.equal(getSoftwareProductionType("web_app").status, "adapter_ready");
  assert.equal(getSoftwareProductionType("api_service").status, "adapter_ready");
  assert.equal(getSoftwareProductionType("mobile_app").status, "product_specific_only");
  assert.equal(getSoftwareProductionType("cloud_service").status, "adapter_ready");
  for (const kind of ["desktop_app", "library", "cli_tool", "firmware", "operating_system", "container_image"] as const) {
    assert.equal(getSoftwareProductionType(kind).status, "adapter_ready", kind);
  }
  for (const kind of ["automation", "data_pipeline", "device_driver", "middleware", "compiler", "programming_tool"] as const) {
    assert.equal(getSoftwareProductionType(kind).status, "contract_only", kind);
  }
});

test("native package formats are catalogued while the actual toolchain remains unprovisioned", () => {
  const mobile = getSoftwareProductionType("mobile_app");
  assert.ok(mobile.formats.includes("apk"));
  assert.ok(mobile.formats.includes("aab"));
  assert.ok(mobile.formats.includes("ipa"));
  assert.equal(mobile.status, "product_specific_only");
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
