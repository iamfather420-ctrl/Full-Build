import assert from "node:assert/strict";
import test from "node:test";
import { planSoftwareProduction } from "./software-production-plan.js";

test("one solution can plan independent Android and iOS outputs without cross-platform substitution", () => {
  const plan = planSoftwareProduction([
    { outputId: "android", kind: "mobile_app", target: "android", format: "apk" },
    { outputId: "ios", kind: "mobile_app", target: "ios", format: "ipa" },
  ]);
  assert.equal(plan.requestedCount, 2);
  assert.equal(plan.routeAvailableCount, 2);
  assert.equal(plan.blockedCount, 0);
  assert.equal(plan.allOutputsRoutable, true);
  assert.deepEqual(plan.outputs.map(item => item.status), ["ROUTE_AVAILABLE", "ROUTE_AVAILABLE"]);
  assert.equal(plan.outputs[0].status === "ROUTE_AVAILABLE" && plan.outputs[0].family, "android");
  assert.equal(plan.outputs[1].status === "ROUTE_AVAILABLE" && plan.outputs[1].family, "ios");
  assert.equal(plan.outputs[1].status === "ROUTE_AVAILABLE" && plan.outputs[1].imageEnv, "SOLVEX_IOS_BUILDER_IMAGE");
});

test("web and API compiled ZIP routes are available and still require a verified toolchain at build time", () => {
  const plan = planSoftwareProduction([
    { outputId: "web", kind: "web_app", target: "browser", format: "zip" },
    { outputId: "api", kind: "api_service", target: "server", format: "zip" },
  ]);
  assert.equal(plan.routeAvailableCount, 2);
  assert.equal(plan.sourcePackageOnlyCount, 0);
  assert.ok(plan.outputs.every(item => item.status === "ROUTE_AVAILABLE"));
});

test("desktop, firmware and container routes are available without generic fallback", () => {
  const plan = planSoftwareProduction([
    { outputId: "desktop", kind: "desktop_app", target: "windows", format: "exe" },
    { outputId: "firmware", kind: "firmware", target: "embedded", format: "tar_gzip" },
    { outputId: "container", kind: "container_image", target: "container", format: "container_image_digest" },
  ]);
  assert.equal(plan.routeAvailableCount, 3);
  assert.equal(plan.blockedCount, 0);
  assert.ok(plan.outputs.every(item => item.status === "ROUTE_AVAILABLE"));
});

test("unwired software categories still fail closed without generic fallback", () => {
  const plan = planSoftwareProduction([
    { outputId: "driver", kind: "device_driver", target: "linux", format: "deb" },
  ]);
  assert.equal(plan.blockedCount, 1);
  assert.equal(plan.outputs[0].status, "BLOCKED");
});

test("invalid target-format pairs are blocked before adapter selection", () => {
  const plan = planSoftwareProduction([
    { outputId: "wrong", kind: "mobile_app", target: "ios", format: "apk" },
  ]);
  assert.equal(plan.outputs[0].status, "BLOCKED");
  assert.equal(plan.outputs[0].reason, "TARGET_FORMAT_NOT_DECLARED");
});

test("Android AAB is independently routable without implying IPA success", () => {
  const plan = planSoftwareProduction([
    { outputId: "aab", kind: "mobile_app", target: "android", format: "aab" },
    { outputId: "ipa", kind: "mobile_app", target: "ios", format: "ipa" },
  ]);
  assert.equal(plan.routeAvailableCount, 2);
  assert.equal(plan.outputs[0].status === "ROUTE_AVAILABLE" && plan.outputs[0].family, "android");
  assert.equal(plan.outputs[1].status === "ROUTE_AVAILABLE" && plan.outputs[1].family, "ios");
});
