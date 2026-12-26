import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  MMTAI_INFRASTRUCTURE,
  MMTAI_PROTOCOL_REFERENCES,
  MMTI_ADMISSION,
  machineAuthorityBoundary,
} from "./mmtai-contract.mjs";

const root = new URL("./", import.meta.url);
const installer = readFileSync(new URL("install-on-host.sh", root), "utf8");
const unit = readFileSync(new URL("solvex-mmti-engine.service", root), "utf8");
const entrypoint = readFileSync(new URL("entrypoint.sh", root), "utf8");
const kinetic = readFileSync(new URL("../../../artifacts/api-server/src/routes/kinetic_native.ts", root), "utf8");

test("MMTAI names the host infrastructure and does not authorize execution", () => {
  assert.equal(MMTAI_INFRASTRUCTURE.canonicalName, "MMTAI");
  assert.equal(MMTAI_INFRASTRUCTURE.expansion, "Modular Multi-Track Autonomous Infrastructure");
  assert.equal(MMTAI_INFRASTRUCTURE.role, "HOST_DOCKER_ENGINE");
  assert.equal(MMTAI_INFRASTRUCTURE.physicalInstallState, "NOT_ATTESTED_BY_SOURCE");
  assert.equal(MMTAI_INFRASTRUCTURE.guestExecutionEnabled, false);
  const boundary = machineAuthorityBoundary();
  assert.equal(boundary.authority, "NOT_GRANTED");
  assert.equal(boundary.authorization, "NOT_GRANTED");
  assert.equal(boundary.execution, "NOT_GRANTED");
  assert.equal(boundary.paradoxEngine, "KINETIC_PARADOX_EATER_NOT_THIS_DAEMON");
  assert.equal(boundary.daisyAiOs, "MEMORY_TRACK_OWNER_WITHOUT_DOCKER_AUTHORITY");
  assert.equal(boundary.guestExecutionEnabled, false);
});

test("legacy MMTI identifiers remain the boot-service compatibility names", () => {
  const ids = MMTI_ADMISSION.compatibilityIdentifiers;
  assert.equal(MMTI_ADMISSION.legacyName, "MMTI");
  assert.equal(MMTI_ADMISSION.expansion, "Modular Multi-Track Autonomous Thinking");
  assert.match(installer, new RegExp(ids.systemdUnit.replace(".", "\\.")));
  assert.match(unit, /WantedBy=multi-user\.target/);
  assert.match(entrypoint, new RegExp(ids.dataRoot));
  assert.match(entrypoint, new RegExp(ids.runtimeDir));
  assert.match(entrypoint, new RegExp(ids.authzPlugin));
  assert.match(installer, new RegExp(ids.envFile));
  assert.doesNotMatch(installer, /SOLVEX_GUEST_EXECUTION_ENABLED=true/);
  assert.doesNotMatch(entrypoint, /SOLVEX_GUEST_EXECUTION_ENABLED=true/);
});

test("Kinetic MMTAI protocol references stay outside the engine and the standalone route", () => {
  for (const protocol of MMTAI_PROTOCOL_REFERENCES) {
    assert.match(kinetic, new RegExp(`name: "${protocol.name}"`));
    assert.match(kinetic, new RegExp(protocol.runtimeStatus));
  }
  assert.match(kinetic, /120 paradox reasoning foundation/);
  assert.match(kinetic, /CONNECTED_THROUGH_PARADOX_EATER_AND_TETHER_BUBBLE_ROUTING; NOT_PROOF/);
  assert.match(kinetic, /The Daisy cognitive runtime \/ Daisy OS is not included/);
});
