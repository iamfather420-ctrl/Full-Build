import assert from "node:assert/strict";
import test from "node:test";
import { buildDaisyReadiness } from "./daisyReadiness";
import { DAISY_LOCAL_MODEL_MEMORY_INSUFFICIENT, type DaisyMemoryAssessment } from "./daisyMemoryGate";

const readyMemory: DaisyMemoryAssessment = { fits: true, code: null, limitBytes: 2_147_483_648, availableBytes: 1_500_000_000, requiredBytes: 393_216_000, source: "cgroup" };
const blockedMemory: DaisyMemoryAssessment = { fits: false, code: DAISY_LOCAL_MODEL_MEMORY_INSUFFICIENT, limitBytes: 536_870_912, availableBytes: 420_000_000, requiredBytes: 393_216_000, source: "cgroup" };
const base = {
  databaseConfigured: true,
  databaseConnected: true,
  modelStatus: "MODEL_FILE_VERIFIED",
  modelBytes: 105_454_176,
  expectedModelBytes: 105_454_176,
  engineAvailable: true,
};

test("readiness requires database, pinned model, engine, and actual memory admission", () => {
  const ready = buildDaisyReadiness({ ...base, memory: readyMemory });
  assert.equal(ready.status, "ready");
  assert.equal(ready.localInferenceMemory.fits, true);
  const blocked = buildDaisyReadiness({ ...base, memory: blockedMemory });
  assert.equal(blocked.status, "not_ready");
  assert.equal(blocked.localInferenceMemory.code, DAISY_LOCAL_MODEL_MEMORY_INSUFFICIENT);
});

test("readiness stays blocked when model, engine, or database is not verified", () => {
  assert.equal(buildDaisyReadiness({ ...base, databaseConnected: false, memory: readyMemory }).status, "not_ready");
  assert.equal(buildDaisyReadiness({ ...base, modelStatus: "MODEL_VERIFICATION_FAILED", memory: readyMemory }).status, "not_ready");
  assert.equal(buildDaisyReadiness({ ...base, engineAvailable: false, memory: readyMemory }).status, "not_ready");
});
