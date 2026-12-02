import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { generateTetherBubbleProposal } from "./tether-bubble-proposal.js";

const input = {
  title: "Reduce operational risk in payment processing",
  description: "The institution needs to reduce operational risk while improving processing efficiency and latency without weakening controls.",
  industry: "Financial services",
  constraints: ["No customer data leaves the tenant", "Preserve auditability", "Keep the existing payment rails unchanged"],
};

test("Tether-Bubble proposal generation is deterministic and source-bound", () => {
  const first = generateTetherBubbleProposal(input);
  const second = generateTetherBubbleProposal(input);
  assert.deepEqual(first, second);
  assert.match(first.input_sha256, /^[a-f0-9]{64}$/);
  assert.match(first.proposal_sha256, /^[a-f0-9]{64}$/);
  const { proposal_sha256, ...base } = first;
  assert.equal(proposal_sha256, createHash("sha256").update(JSON.stringify(base)).digest("hex"));
});

test("CRLF and LF source descriptions produce the same canonical source digest", () => {
  const lf = generateTetherBubbleProposal(input);
  const crlf = generateTetherBubbleProposal({ ...input, description: input.description.replace(/\\n/g, "\\r\\n") });
  assert.equal(lf.input_sha256, crlf.input_sha256);
});

test("problem context participates in deterministic historical-key selection", () => {
  const latency = generateTetherBubbleProposal({
    ...input,
    description: "Reduce latency, speed, throughput, and processing overhead in an iterative optimization pipeline.",
  });
  const partitioning = generateTetherBubbleProposal({
    ...input,
    description: "Partition data, metrics, KPIs, and reports to expose hidden confounding variables across business units.",
  });
  assert.notEqual(latency.primary_key, partitioning.primary_key);
});

test("proposal output never promotes heuristic confidence to proof or verification", () => {
  const proposal = generateTetherBubbleProposal(input);
  assert.equal(proposal.status, "DRAFT_UNVERIFIED");
  assert.equal(proposal.evidence_status, "HYPOTHESIS_ONLY");
  assert.equal("confidence" in proposal, false);
  assert.doesNotMatch(proposal.directive, /verified against/i);\n  assert.ok(proposal.execution_path.every(step => !step.startsWith("CONFIDENCE:")));
  assert.match(proposal.rationale, /not evidence that the proposed intervention works/i);
  assert.ok(proposal.validation_required.length >= 4);
});

test("invalid or oversized problem input is rejected", () => {
  assert.throws(() => generateTetherBubbleProposal({ ...input, title: " " }), /Problem title/);
  assert.throws(() => generateTetherBubbleProposal({ ...input, description: "short" }), /Problem description/);
  assert.throws(() => generateTetherBubbleProposal({ ...input, constraints: Array.from({ length: 41 }, () => "x") }), /Constraints/);
});
