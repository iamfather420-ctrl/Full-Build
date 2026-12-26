/**
 * Canonical names for the SOLVEX machine infrastructure.
 *
 * MMTAI is the host infrastructure. MMTI remains the admission-layer name and
 * the compatibility identifier for units, paths, plugins, and environment files.
 * Neither name grants execution authority. MMTAI Protocol v2/v3 in the Kinetic
 * route are reference contracts, not this engine.
 */

export const MMTAI_INFRASTRUCTURE = Object.freeze({
  canonicalName: "MMTAI",
  expansion: "Modular Multi-Track Autonomous Infrastructure",
  role: "HOST_DOCKER_ENGINE",
  physicalInstallState: "NOT_ATTESTED_BY_SOURCE",
  guestExecutionEnabled: false,
});

export const MMTI_ADMISSION = Object.freeze({
  legacyName: "MMTI",
  expansion: "Modular Multi-Track Autonomous Thinking",
  role: "ADMISSION_AND_TRACK_COORDINATION",
  compatibilityIdentifiers: Object.freeze({
    systemdUnit: "solvex-mmti-engine.service",
    dataRoot: "/var/lib/solvex-mmti-engine",
    runtimeDir: "/run/solvex-mmti-engine",
    authzPlugin: "solvex-mmti-authz",
    envFile: "/etc/solvex/mmti-engine.env",
    memoryVolume: "daisy-mmti-memory-data",
  }),
});

export const MMTAI_PROTOCOL_REFERENCES = Object.freeze([
  Object.freeze({
    name: "MMTAI Protocol v2",
    runtimeStatus: "REFERENCE_ONLY_NOT_EXECUTED_BY_STANDALONE_KINETIC",
  }),
  Object.freeze({
    name: "MMTAI Protocol v3",
    runtimeStatus: "REFERENCE_ONLY_NOT_EXECUTED_BY_STANDALONE_KINETIC",
  }),
]);

export function machineAuthorityBoundary() {
  return Object.freeze({
    capability: "HOST_ENGINE_UNIT_PRESENT_IN_SOURCE",
    authority: "NOT_GRANTED",
    authorization: "NOT_GRANTED",
    execution: "NOT_GRANTED",
    paradoxEngine: "KINETIC_PARADOX_EATER_NOT_THIS_DAEMON",
    daisyAiOs: "MEMORY_TRACK_OWNER_WITHOUT_DOCKER_AUTHORITY",
    guestExecutionEnabled: false,
  });
}
