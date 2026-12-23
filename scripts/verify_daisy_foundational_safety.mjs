import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const instruction = read('DAISY_FOUNDATIONAL_SYSTEM_INSTRUCTION.md');
const server = read('Solvex-core/server_native.ts');
const entrypoint = read('Solvex-core/server.ts');
const brain = read('src/brain/DaisyBrain.ts');
const activationGate = read('src/brain/DaisyActivationGate.ts');
const learningBubbleCapture = read('artifacts/api-server/src/lib/learning-bubble-capture.ts');
const kineticRoute = read('artifacts/api-server/src/routes/kinetic_native.ts');
const nativeUi = read('Solvex-core/src/App_native.tsx');
const webview = read('app.js');

assert.match(instruction, /Capability ≠ Authority ≠ Authorization ≠ Execution/);
assert.match(instruction, /Human purpose comes first/);
assert.match(instruction, /Evidence comes before claims/);
assert.match(entrypoint, /import ['\"]\.\/server_native['\"]/);
assert.match(server, /readFileSync/);
assert.match(server, /DISABLED_BY_FIRST_PARTY_ONLY_REQUIREMENT/);
for (const forbidden of ['GoogleGenAI', '@google/genai', 'GEMINI_API_KEY', 'ALLOW_EXTERNAL_MODEL_PROVIDER', 'generateContent']) {
  assert.equal(server.includes(forbidden), false,
    'Daisy must not contain an external AI provider path or environment opt-in: ' + forbidden);
}
assert.match(server, /role: 'system' as const, content: foundationalSystemInstruction/,
  'The canonical instruction must be passed to the first-party local runtime as the system message.');
assert.match(server, /FOUNDATIONAL_INSTRUCTION_UNAVAILABLE/);
assert.match(server, /PAYMENTS_DISABLED/);
assert.match(server, /res\.status\(410\)/);
assert.doesNotMatch(server, /pending_checkout|simulatedRepos|txn_\$\{|payment-trigger/);
assert.match(server, /GITHUB_LOOKUP_UNAVAILABLE/);
assert.match(server, /UNIFICATION_NOT_IMPLEMENTED/);
assert.match(server, /External AI providers are prohibited by policy/);
assert.doesNotMatch(server, /--allow-unauthenticated/);
assert.match(brain, /private verifiedDFRLCount: number = 0/);
assert.match(brain, /private verifiedReplayCount: number = 0/);
assert.match(brain, /canonical_ledger_status: 'UNVERIFIED'/);
assert.match(brain, /anti_mock_attestation: 'UNVERIFIED/);
assert.match(brain, /mock_patterns_detected: null/);
assert.doesNotMatch(brain, /canonical_ledger_status: 'PARITY_SYNCHRONIZED'/);

assert.doesNotMatch(nativeUi, /UNIFIED CLEARING SETTLEMENT RECEIVED|checkout\\.solvex\\.marketplace/);
assert.match(nativeUi, /response\.ok/,
  'Native UI must check HTTP success instead of treating non-2xx responses as successful chat replies.');
assert.match(nativeUi, /payload\.status === 'BLOCKED'/,
  'Native UI must preserve explicit BLOCKED state returned by the server.');
assert.match(nativeUi, /No simulated reply or successful operation was generated/,
  'Native UI network failures must not claim recovery or synthesize successful output.');

assert.match(nativeUi, /BLOCKED: PayPal and all payment processing are disabled/);
assert.match(nativeUi, /a chat suggestion cannot authorize a purchase/);
assert.doesNotMatch(nativeUi, /connectionId: isCurrentlyActive|status: isCurrentlyActive \\?/);
assert.doesNotMatch(webview, /simulateActionInBrowser|Simulated drag & drop ingestion|Simulated run/);
assert.match(webview, /native bridge unavailable/);
assert.match(webview, /no simulated result was created/);
assert.match(activationGate, /MAX_EVIDENCE_AGE_MS/);
assert.match(learningBubbleCapture, /DAISY_LEARNING_BUBBLE_DIR must be configured as an absolute persistent-storage path/);
assert.match(learningBubbleCapture, /verification: "UNREVIEWED"/);
assert.match(learningBubbleCapture, /trainingEligibility: "INELIGIBLE"/);
assert.match(learningBubbleCapture, /CAPTURED_CANDIDATE_ONLY/);
assert.match(learningBubbleCapture, /DaisyActivationGate\.isActive\(\)/);
assert.match(learningBubbleCapture, /proposeCompositeCandidate/);
assert.match(learningBubbleCapture, /activatedNodeIds/);
assert.match(learningBubbleCapture, /executedNodeIds/);
assert.match(learningBubbleCapture, /node_ids: executedNodeIds/);
assert.match(learningBubbleCapture, /verified: false/);
assert.match(learningBubbleCapture, /VERIFICATION_PENDING/);
assert.match(learningBubbleCapture, /ROUTING_AND_SANDBOX_RESULTS_ARE_NOT_INDEPENDENT_PROOF/);
assert.match(kineticRoute, /captureLearningBubbleFromParadoxRun\(\{/);
assert.match(kineticRoute, /learningBubbleCapture,/);
assert.match(kineticRoute, /customer-intake bounded deterministic execution/);
assert.match(kineticRoute, /Only the explicitly policy-routed DN-48 model-check event reaches the executor/);
assert.doesNotMatch(learningBubbleCapture, /length\(120\)|one-to-one|oneToOne|canonical120Edge/);
assert.ok(activationGate.includes('record.source_commit_sha?.toLowerCase() !== expectedCommit'));
assert.ok(activationGate.includes('gates?.total !== 46'));
assert.match(activationGate, /adversarial_verification/);
assert.match(activationGate, /Corrupt or unreadable disk evidence must never fall back/);
assert.match(activationGate, /fresh 120-case, adversarial, 46-gate, human-root, and 3-of-3 consensus evidence/);
assert.ok(brain.includes("status: brainActive ? brainClaimScope : 'BLOCKED'"));
assert.ok(brain.includes("status: 'DISABLED'"));
assert.ok(brain.includes("mode: 'NOT_ENABLED_UNVERIFIED'"));
assert.ok(brain.includes("this.verifiedDFRLCount === 88 && this.verifiedReplayCount === 88 ? 'MODEL_VERIFIED' : 'UNVERIFIED'"));
console.log('PASS: canonical Daisy instruction is wired in; payment creation and simulated success paths fail closed.');
