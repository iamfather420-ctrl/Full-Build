import { createHash } from "node:crypto";
import { resolveHeuristic, type ResolutionVector } from "./tether-bubble-kernel.js";

export interface TetherBubbleProblemInput {
  title: string;
  description: string;
  industry: string;
  constraints: string[];
}

export interface TetherBubbleProposal {
  schema_version: 1;
  generator_id: "SOLVEX_TETHER_BUBBLE_HEURISTIC_V2";
  generator_source: {
    repository: "Solvexb2b/bdc-project";
    commit: "0827c470e7e709c4e2ae30c2f58d5a1c41c7986e";
    path: "artifacts/api-server/src/lib/heuristic-kernel.ts";
  };
  status: "DRAFT_UNVERIFIED";
  evidence_status: "HYPOTHESIS_ONLY";
  title: string;
  solution_type: string;
  primary_key: string;
  secondary_key: string;
  directive: string;
  rationale: string;
  execution_path: string[];
  input_sha256: string;
  proposal_sha256: string;
  validation_required: string[];
}

function canonicalInput(input: TetherBubbleProblemInput): string {
  return JSON.stringify({
    title: input.title.trim(),
    description: input.description.replace(/\\r\\n/g, "\\n").trim(),
    industry: input.industry.trim(),
    constraints: input.constraints.map(value => value.trim()),
  });
}

function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function rewriteAsProposal(directive: string): string {
  return directive
    .replace(/is resolved by injecting/gi, "may be addressed by exploring")
    .replace(/as the primary equilibrating force, verified against/gi,
      "as a candidate primary framework, then compared conceptually with")
    .replace(/verified against/gi, "compared conceptually with");
}

/**
 * Reuses the deterministic Tether-Bubble key-selection kernel as a proposal
 * generator. Its heuristic confidence is deliberately not exposed as proof.
 */
export function generateTetherBubbleProposal(input: TetherBubbleProblemInput): TetherBubbleProposal {
  if (!input || typeof input !== "object") throw new TypeError("Problem input is required.");
  if (typeof input.title !== "string" || !input.title.trim() || input.title.length > 160) {
    throw new TypeError("Problem title must contain 1–160 characters.");
  }
  if (typeof input.description !== "string" || input.description.trim().length < 20 || input.description.length > 20_000) {
    throw new TypeError("Problem description must contain 20–20,000 characters.");
  }
  if (typeof input.industry !== "string" || !input.industry.trim() || input.industry.length > 120) {
    throw new TypeError("Industry must contain 1–120 characters.");
  }
  if (!Array.isArray(input.constraints) || input.constraints.length > 40 ||
      input.constraints.some(value => typeof value !== "string" || value.length > 1000)) {
    throw new TypeError("Constraints must be an array of at most 40 strings, each at most 1,000 characters.");
  }

  const canonical = canonicalInput(input);
  const inputSha256 = digest(canonical);
  const context = [input.title, input.description, input.industry, ...input.constraints].join("\\n");
  const vector: ResolutionVector = resolveHeuristic({
    category: input.industry.trim(),
    entropy: 0,
    ageMs: 0,
    accretionGapUSD: 0,
    title: input.title.trim(),
    paymentOffer: "0",
    context,
  });

  const base = {
    schema_version: 1 as const,
    generator_id: "SOLVEX_TETHER_BUBBLE_HEURISTIC_V2" as const,
    generator_source: {
      repository: "Solvexb2b/bdc-project" as const,
      commit: "0827c470e7e709c4e2ae30c2f58d5a1c41c7986e" as const,
      path: "artifacts/api-server/src/lib/heuristic-kernel.ts" as const,
    },
    status: "DRAFT_UNVERIFIED" as const,
    evidence_status: "HYPOTHESIS_ONLY" as const,
    title: `Proposed synthesis: ${input.title.trim()}`,
    solution_type: vector.solutionType,
    primary_key: vector.primaryKey ?? "UNASSIGNED",
    secondary_key: vector.secondaryKey ?? "UNASSIGNED",
    directive: rewriteAsProposal(vector.directive),
    rationale: `The deterministic kernel selected ${vector.primaryKey ?? "a primary key"} and ${vector.secondaryKey ?? "a secondary key"} through tag overlap with the submitted problem context. These are conceptual resolution frameworks, not evidence that the proposed intervention works. The generated content is a draft for human review.`,
    execution_path: vector.executionPath.filter(step => !step.startsWith("CONFIDENCE:")),
    input_sha256: inputSha256,
    validation_required: [
      "Confirm that the selected historical principles actually apply to the submitted problem.",
      "Translate the proposal into measurable requirements and acceptance criteria.",
      "Check technical, operational, legal, privacy, and cost feasibility with the responsible subject-matter experts.",
      "Test the proposed intervention against a documented baseline using reproducible evidence.",
      "Obtain independent verification before treating any result as proven or customer-approved.",
    ],
  };

  const proposalSha256 = digest(JSON.stringify(base));
  return { ...base, proposal_sha256: proposalSha256 };
}
