import { createHash } from "node:crypto";

export type ComplianceStageStatus = "PASSED" | "BLOCKED";

export interface CrystalClearManifest {
  schema: "solvex.crystal-clear.manifest.v1";
  createdAt: string;
  problemDigest: string;
  solutionDigest: string;
  previousManifestDigest: string | null;
  manifestDigest: string;
  integrity: {
    algorithm: "SHA-256";
    status: "HASHED_NOT_SIGNED";
    claim: "content-integrity-only";
  };
  immutability: {
    status: "NOT_ESTABLISHED";
    reason: string;
  };
  distribution: {
    status: "BLOCKED";
    authorized: false;
    blockers: string[];
  };
  stages: Array<{ stage: string; status: ComplianceStageStatus; reason: string }>;
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(",")}}`;
}

function sha256(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value), "utf8").digest("hex");
}

export function createCrystalClearManifest(input: {
  problem: { title: string; description: string; category: string };
  solution: unknown;
  createdAt?: string;
  previousManifestDigest?: string | null;
}): CrystalClearManifest {
  const previous = input.previousManifestDigest ?? null;
  if (previous !== null && !/^[a-f0-9]{64}$/i.test(previous)) {
    throw new Error("previousManifestDigest must be a 64-character SHA-256 digest");
  }

  const problemDigest = sha256(input.problem);
  const solutionDigest = sha256(input.solution);
  const createdAt = input.createdAt ?? new Date().toISOString();

  const manifestBody = {
    schema: "solvex.crystal-clear.manifest.v1" as const,
    createdAt,
    problemDigest,
    solutionDigest,
    previousManifestDigest: previous,
  };
  const manifestDigest = sha256(manifestBody);

  return {
    ...manifestBody,
    manifestDigest,
    integrity: {
      algorithm: "SHA-256",
      status: "HASHED_NOT_SIGNED",
      claim: "content-integrity-only",
    },
    immutability: {
      status: "NOT_ESTABLISHED",
      reason: "No externally anchored append-only ledger or independent storage attestation is connected to this standalone Kinetic service.",
    },
    distribution: {
      status: "BLOCKED",
      authorized: false,
      blockers: [
        "INDEPENDENT_EVIDENCE_NOT_ATTACHED",
        "INDEPENDENT_VERIFIER_ATTESTATION_NOT_PRESENT",
        "DURABLE_IMMUTABLE_LEDGER_NOT_CONNECTED",
        "AUTHORIZED_RELEASE_SIGNATURE_NOT_PRESENT",
      ],
    },
    stages: [
      { stage: "problem_intake", status: "PASSED", reason: "Required problem fields validated." },
      { stage: "kinetic_synthesis", status: "PASSED", reason: "Existing deterministic Kinetic kernel returned a candidate solution." },
      { stage: "crystal_clear_manifest_hash", status: "PASSED", reason: "Problem and solution content digests and manifest digest were computed." },
      { stage: "independent_evidence", status: "BLOCKED", reason: "No independent evidence adapter is connected." },
      { stage: "independent_verification", status: "BLOCKED", reason: "No independent verifier attestation is present." },
      { stage: "immutable_audit_persistence", status: "BLOCKED", reason: "No externally anchored append-only ledger is connected." },
      { stage: "authorized_distribution", status: "BLOCKED", reason: "Distribution is fail-closed until every required control is satisfied." },
    ],
  };
}

export function verifyCrystalClearManifest(manifest: CrystalClearManifest): boolean {
  const { manifestDigest, integrity: _integrity, immutability: _immutability, distribution: _distribution, stages: _stages, ...body } = manifest;
  return /^[a-f0-9]{64}$/i.test(manifestDigest) && sha256(body) === manifestDigest;
}
