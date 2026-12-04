import assert from "node:assert/strict";
import test from "node:test";
import { disableAdminDemoMode, enableAdminDemoMode, getAdminDemoState, isAdminDemoModeEnabled } from "./admin-demo-mode";

test("admin demonstration mode starts blocked", () => {
  disableAdminDemoMode(1_000);
  assert.equal(getAdminDemoState(1_000).state, "BLOCKED");
  assert.equal(isAdminDemoModeEnabled(1_000), false);
});

test("admin can enable a bounded zero-price demonstration window", () => {
  const state = enableAdminDemoMode({ actorEmail: "DaisyHaminja@gmail.com", durationSeconds: 900, now: 10_000 });
  assert.equal(state.state, "ENABLED");
  assert.equal(state.price, 0);
  assert.equal(state.enabledBy, "daisyhaminja@gmail.com");
  assert.equal(state.expiresAt, new Date(910_000).toISOString());
  assert.equal(isAdminDemoModeEnabled(909_999), true);
  assert.equal(isAdminDemoModeEnabled(910_000), false);
});

test("admin can immediately block an active demonstration", () => {
  enableAdminDemoMode({ actorEmail: "daisyhaminja@gmail.com", durationSeconds: 900, now: 20_000 });
  assert.equal(disableAdminDemoMode(20_001).state, "BLOCKED");
  assert.equal(isAdminDemoModeEnabled(20_001), false);
});

test("duration outside the bounded window is rejected", () => {
  assert.throws(() => enableAdminDemoMode({ actorEmail: "daisyhaminja@gmail.com", durationSeconds: 0 }), /DURATION/);
  assert.throws(() => enableAdminDemoMode({ actorEmail: "daisyhaminja@gmail.com", durationSeconds: 3601 }), /DURATION/);
});

test("empty admin identity is rejected", () => {
  assert.throws(() => enableAdminDemoMode({ actorEmail: " ", durationSeconds: 60 }), /ADMIN_IDENTITY/);
});
