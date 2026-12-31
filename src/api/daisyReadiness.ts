import type { DaisyMemoryAssessment } from "./daisyMemoryGate";

export type DaisyReadinessInput = {
  databaseConfigured: boolean;
  databaseConnected: boolean;
  modelStatus: string;
  modelBytes: number;
  expectedModelBytes: number;
  engineAvailable: boolean;
  memory: DaisyMemoryAssessment;
};

export function buildDaisyReadiness(input: DaisyReadinessInput) {
  const modelVerified = input.modelStatus === "MODEL_FILE_VERIFIED" &&
    input.modelBytes === input.expectedModelBytes;
  const status = input.databaseConnected && modelVerified && input.engineAvailable && input.memory.fits
    ? "ready"
    : "not_ready";
  return {
    status,
    database: { configured: input.databaseConfigured, connected: input.databaseConnected },
    model: { status: input.modelStatus, verified: modelVerified, bytes: input.modelBytes },
    inferenceEngine: { available: input.engineAvailable },
    localInferenceMemory: {
      fits: input.memory.fits,
      code: input.memory.code,
      limitBytes: input.memory.limitBytes,
      availableBytes: input.memory.availableBytes,
      requiredBytes: input.memory.requiredBytes,
      source: input.memory.source,
    },
  };
}
