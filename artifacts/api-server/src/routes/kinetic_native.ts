import { Router } from "express";
import { createHash, timingSafeEqual } from "node:crypto";
import { triggerConsensusProbe } from "../lib/workers";
import { resolveHeuristic, kernelStatus, type ParadoxState } from "../lib/heuristic-kernel";
import { createCrystalClearManifest } from "../lib/crystal-clear-gate";
import { ingestWithParadoxEater } from "../lib/paradox-eater";
import { buildSupplyChainRiskSolution } from "../lib/supply-chain-risk-solution";
import { runConnectorSandbox, ConnectorPayloadError } from "../lib/sap-saas-connector";
import { runAcceptanceReceipt } from "../lib/sap-saas-sandbox-runtime";
import { buildSapSaasIntegrationSolution } from "../lib/sap-saas-solution";
import { coerceUniversalSubmission, readBackUniversalReceipt, runUniversalAcceptance, solveUniversally, submitConfiguredVerifier, UniversalSubmissionError } from "../lib/universal-solution-engine";
import { refuseUnverifiedLearningAdmission, runActivatedParadoxExecutions, runDeclaredNodeExecutions } from "../../../../src/brain/ParadoxTrackSession";
import { verifySolutionOnly } from "../lib/solution-sandbox-verification";
import { sealCustomerProof } from "../lib/customer-proof-terminal";
import { customerWorkspacePage, deliverProvedJit } from "../lib/customer-workspace";

const router = Router();

function executionAuth(req: { header(name: string): string | undefined }): "authorized" | "unconfigured" | "unauthorized" {
  const expected = process.env.SOLVEX_EXECUTION_TOKEN ?? "";
  if (!expected) return "unconfigured";
  const supplied = req.header("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  const expectedBytes = Buffer.from(expected);
  const suppliedBytes = Buffer.from(supplied);
  if (expectedBytes.length !== suppliedBytes.length || !timingSafeEqual(expectedBytes, suppliedBytes)) return "unauthorized";
  return "authorized";
}

async function executeActivatedParadoxes(tenantId: string, tetherNetwork: {
  paradox_activations?: Array<{ id: string; status: string }>;
  node_activations?: Array<{ id: string; fired_by: string[] }>;
  domain_adapter?: { node_mappings?: Record<string, string[]> } | null;
}) {
  const activatedIds = (tetherNetwork.paradox_activations ?? [])
    .filter((item) => item.status === "ACTIVATED")
    .map((item) => item.id);
  const nodeIdsByParadox = new Map<string, string[]>();
  for (const node of tetherNetwork.node_activations ?? []) {
    for (const paradoxCode of node.fired_by ?? []) {
      nodeIdsByParadox.set(paradoxCode, [...(nodeIdsByParadox.get(paradoxCode) ?? []), node.id]);
    }
  }
  return runActivatedParadoxExecutions({
    tenantId,
    activations: activatedIds.map((paradoxCode) => ({
      paradoxCode,
      nodeIds: tetherNetwork.domain_adapter?.node_mappings?.[paradoxCode]
        ?? nodeIdsByParadox.get(paradoxCode)
        ?? [],
    })),
    execute: async (nodeId) => {
      const { DaisySubsystemExecutors } = await import("../../../../src/nodes/DaisySubsystemExecutors");
      return DaisySubsystemExecutors.getInstance().executeNode(nodeId);
    },
  });
}

class ParadoxExecutionRequiredError extends Error {
  constructor(readonly receipt: Awaited<ReturnType<typeof executeActivatedParadoxes>>) {
    super("ENGINE_INTEGRITY_FAILURE: every activated paradox must execute through its problem-conditioned TetherSession pathway");
    this.name = "ParadoxExecutionRequiredError";
  }
}

function buildLateInvoiceSolution(problem: { title: string; description: string; category: string }) {
  const source = `${problem.title} ${problem.description} ${problem.category}`.toLowerCase();
  const lateInvoice = /invoice|receivable|payment|past.?due|late.?pay|cash.?flow|dso|collections/.test(source);
  if (!lateInvoice) return null;

  return {
    solutionKind: "B2B_ACCOUNTS_RECEIVABLE_OPERATING_PLAN",
    recommendation: "Implement a segmented accounts-receivable control loop before extending credit or offering financing. Fix preventable invoice friction first, then manage payment risk by customer segment.",
    diagnosis: {
      problem: "Customers are paying B2B invoices after their contractual due dates, increasing working-capital uncertainty for suppliers.",
      rootCauseHypotheses: [
        { cause: "Administrative processing or approval bottleneck", signals: ["Invoice is received but not entered, matched, approved or scheduled on time", "Required PO, receiving, acceptance or vendor-master data is missing"], test: "Timestamp invoice receipt, matching, approval, acceptance and payment scheduling; identify the first stalled handoff." },
        { cause: "Invoice or contract dispute", signals: ["A documented pricing, quantity, quality, tax or contractual objection exists"], test: "Record dispute reason, disputed amount, notice date, accountable owner and resolution date; separate disputed from undisputed balances." },
        { cause: "Customer liquidity or cash-flow constraint", signals: ["Customer acknowledges the debt but requests extensions, installments or repeated deferrals"], test: "Confirm directly with the customer and compare payment behaviour across invoices; do not infer insolvency from lateness alone." },
        { cause: "Buyer payment-run or internal approval schedule", signals: ["Approved invoices wait for a periodic payment batch or additional internal authorization"], test: "Compare approval completion, scheduled payment-run date, contractual due date and actual settlement date." },
        { cause: "Delivery, acceptance or service-performance issue", signals: ["Receipt, acceptance, proof of delivery or service sign-off is incomplete or contested"], test: "Reconcile invoice events against delivery, acceptance and customer service records." },
        { cause: "Payment-rail or remittance failure", signals: ["Payment was initiated but rejected, misrouted, delayed or cannot be reconciled"], test: "Match remittance advice, bank settlement, rejection codes and ledger posting timestamps." },
        { cause: "Credit terms or exposure mismatch", signals: ["Observed days-to-pay and overdue exposure consistently exceed the account's approved risk assumptions"], test: "Compare agreed terms, actual days-to-pay, overdue balance and credit exposure by account." }
      ],
      evidenceStatus: "HYPOTHESES_TO_TEST_NOT_ESTABLISHED_FACTS"
    },
    operatingPlan: [
      { step: 1, name: "Make invoices right first time", actions: ["Validate customer legal entity, billing contact, PO number, tax fields, line-item quantities and delivery/acceptance references before sending.", "Transmit through each customer's required channel and retain a timestamped delivery/acceptance receipt."], owner: "Order-to-cash operations", targetMetric: "First-pass invoice acceptance rate" },
      { step: 2, name: "Start the collection clock at verified receipt", actions: ["Record invoice issue, customer receipt/acceptance, contractual due date, dispute status and every contact attempt.", "Send a friendly confirmation shortly after verified receipt, a reminder before due date, and a due-date notice; escalate overdue accounts on a defined schedule."], owner: "Accounts receivable", targetMetric: "Days from invoice receipt to payment" },
      { step: 3, name: "Classify the actual delay before choosing an intervention", actions: ["Assign each overdue invoice a cause code: administrative/approval bottleneck, invoice dispute, customer liquidity constraint, buyer payment-run schedule, delivery/acceptance issue, or payment-rail/remittance failure.", "Attach timestamped records supporting the classification; allow UNKNOWN when evidence is insufficient and do not label a customer insolvent based only on late payment.", "Route the issue to the team able to resolve that cause; isolate only the genuinely disputed amount while continuing appropriate handling of undisputed balances."], owner: "AR case owner with billing, sales, operations and customer AP", targetMetric: "Overdue value by evidenced root-cause category and time to resolution" },
      { step: 4, name: "Segment credit and escalation", actions: ["Segment accounts using observed days-to-pay, overdue frequency, dispute rate and exposure—not intuition alone.", "For persistently late accounts, review future order limits, deposits, milestone billing or shorter terms with the commercial owner; preserve contractual and legal review before changing terms or suspending supply."], owner: "Credit control and commercial lead", targetMetric: "Overdue balance and exposure by risk segment" },
      { step: 5, name: "Offer early payment only when economics work", actions: ["Calculate discount cost = invoice face value × discount rate; estimate funding benefit = accelerated cash × annual marginal funding rate × days accelerated ÷ 365.", "Approve a discount only when the funding benefit and any evidenced reduction in collection/admin cost exceed the discount cost, after checking margin, customer behaviour, fees and operational constraints.", "Show the break-even annual funding rate = discount rate × 365 ÷ days accelerated (for a simple, non-compounded comparison); document assumptions and require finance approval. Do not apply blanket discounts."], owner: "Finance", targetMetric: "Net benefit after discount cost per invoice" },
      { step: 6, name: "Review a weekly exception queue", actions: ["Prioritise largest overdue exposures, newly disputed invoices, broken promises-to-pay and customers exceeding approved limits.", "Assign one accountable owner and dated next action to every priority exception."], owner: "AR manager", targetMetric: "Overdue ageing and kept-promise rate" }
    ],
    measurement: {
      baselineRequired: ["Invoice count and value", "Contractual terms", "Verified receipt dates", "Actual payment dates", "Dispute reasons and resolution dates", "Customer concentration and exposure"],
      metrics: ["Days sales outstanding (DSO)", "Percentage of receivables overdue", "Overdue value by ageing bucket", "First-pass invoice acceptance rate", "Dispute rate and average resolution time", "Promise-to-pay kept rate", "Bad-debt/write-off rate", "Cash collected per week"],
      evaluation: "Capture a baseline before rollout; compare matched customer cohorts over at least two complete billing/payment cycles. Stratify results by evidenced delay cause and invoice value; report counts, values, medians and distributions, customer mix and confidence/uncertainty. Do not claim causation from a simple before/after change. Define success and stop criteria before the pilot."
    },
    jurisdictionalReview: {
      status: "REQUIRED_BEFORE_LEGAL_ESCALATION_OR_TERM_CHANGES",
      requiredInputs: ["Governing-law clause and contract jurisdiction", "Customer and supplier locations", "Commercial contract type and public-sector/federal procurement status", "Contractual invoice, receipt, acceptance and due-date triggers", "Agreed late-interest, recovery-cost and early-payment-discount clauses"],
      requiredChecks: ["Have qualified counsel or an authorized compliance owner verify applicable national, state/provincial and sector-specific rules before calculating statutory interest, adding fees, changing terms, suspending supply or initiating formal collection.", "Do not apply public-procurement payment statutes to private B2B invoices unless the transaction is actually within their scope.", "Do not treat EU Late Payment Directive rules or US federal Prompt Payment Act rules as universal rules for all B2B transactions."],
      legalConclusion: "NONE_MADE; JURISDICTION_AND_CONTRACT_REVIEW_REQUIRED"
    },
    softwareSpecification: {
      product: "Accounts Receivable Control Tower",
      modules: ["Invoice and PO validation checklist", "Customer receipt and due-date ledger", "Automated reminder scheduler with customer-specific rules", "Dispute case queue with reason codes and ownership", "Customer payment-behaviour segmentation", "Credit exposure and overdue ageing dashboard", "Promise-to-pay tracking", "Audit trail and exportable weekly review"],
      coreEntities: ["Customer", "ContractTerms", "Invoice", "InvoiceEvent", "Payment", "DisputeCase", "CollectionAction", "CreditDecision"],
      keyRules: ["Due dates derive from verified contractual terms and the agreed receipt/acceptance trigger.", "Partial payments and disputed amounts remain separately visible.", "Every overdue invoice receives an evidenced cause code or UNKNOWN; unsupported root-cause guesses are prohibited.", "Jurisdiction and contract review is mandatory before statutory interest, recovery fees, term changes, suspension or formal legal escalation.", "No automatic change to contract terms, credit limits, supply status or customer charges.", "Every user action and automated notice is timestamped and attributable.", "Escalations require configurable customer-specific policies and human review."],
      integrations: ["Accounting/ERP invoice and payment records", "Order and delivery/acceptance records", "Email or customer portal for notices"],
      acceptanceTests: ["A rejected invoice is flagged before collection reminders begin.", "A disputed line item is separated from the undisputed balance.", "A partial payment updates remaining balance and ageing correctly.", "A due-date change requires an attributable authorized user and audit record.", "The dashboard reconciles to the source ledger for a selected period.", "An overdue invoice with missing receipt/acceptance evidence is classified UNKNOWN or administrative-review-required, not customer liquidity failure.", "A payment already initiated but not settled is routed to payment-rail reconciliation.", "A private B2B invoice is not assigned federal Prompt Payment Act or EU statutory rights without verified transaction scope and governing law.", "A discount calculation displays discount cost, funding benefit, break-even annual rate and finance approval; it rejects unsupported blanket discounting."]
    },
    assumptionsAndConstraints: ["No public funding, tax transfer, guaranteed collection outcome or new financing facility is assumed.", "Customer contracts, jurisdictional rules, data-protection requirements and existing ERP capabilities must be checked before implementation.", "No specific savings, DSO reduction or ROI is claimed without the business's baseline data."],
    validationPlan: ["Sample recent paid, overdue and disputed invoices to classify actual delay causes.", "Reconcile invoice events and cash receipts to the accounting ledger.", "Calculate current DSO and overdue ageing using a consistent definition.", "Pilot reminder and dispute workflows with a limited customer cohort.", "Compare results with a matched cohort and review unintended effects before wider rollout."],
    evidenceStatus: "NO_EXTERNAL_EVIDENCE_CONNECTED; BUSINESS_BASELINE_REQUIRED",
    releaseStatus: "CANDIDATE_ONLY_REQUIRES_BUSINESS_REVIEW"
  };
}

/**
 * Produce a concrete, problem-relevant operating proposal where a supported
 * business domain is recognised. Historical paradox keys are not presented
 * as a business solution. Unrecognised domains remain explicitly exploratory.
 */
router.get("/kinetic/sap-saas-connector/status", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.status(200).json({
    status: "ready",
    connector: "SOLVEX_JIT_SAP_SAAS_CONNECTOR_SANDBOX_V1",
    solutionKind: "B2B_SAP_ON_PREM_SAAS_BIDIRECTIONAL_CONNECTOR",
    // Render injects this immutable revision identifier into each deployed service.
    buildCommit: process.env.RENDER_GIT_COMMIT ?? null,
  });
});

router.post("/kinetic/sap-saas-connector/preview", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const auth = executionAuth(req);
  if (auth !== "authorized") {
    res.status(auth === "unconfigured" ? 503 : 401).json({ state: auth === "unconfigured" ? "EXECUTION_AUTH_NOT_CONFIGURED" : "AUTHENTICATION_REQUIRED" });
    return;
  }
  try {
    const result = runConnectorSandbox(req.body?.direction, req.body?.payload);
    res.status(200).json(result);
  } catch (error) {
    if (error instanceof ConnectorPayloadError) {
      res.status(400).json({
        contract: "SOLVEX_JIT_SAP_SAAS_CONNECTOR_SANDBOX_V1",
        state: "PAYLOAD_REJECTED",
        error: error.message,
        externalSystemsContacted: false,
        persisted: false,
        productionWriteAuthorized: false,
        releaseAuthorized: false,
      });
      return;
    }
    res.status(400).json({ state: "PAYLOAD_REJECTED", externalSystemsContacted: false, persisted: false });
  }
});

router.post("/kinetic/problems", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const submission = coerceUniversalSubmission(req.body);
    const paradoxEater = ingestWithParadoxEater({
      title: submission.title,
      description: submission.description,
      category: submission.category ?? "unspecified",
    }, submission.hypotheses ?? []);
    const paradoxExecution = await executeActivatedParadoxes(submission.tenantId ?? "tenant:unspecified", paradoxEater.tetherNetwork);
    if (paradoxExecution.status !== "PARADOX_EXECUTION_COMPLETE") {
      res.status(409).json({
        state: "ENGINE_INTEGRITY_FAILURE",
        reason: "No solution synthesis is permitted unless every activated paradox executes through its problem-conditioned pathway.",
        paradoxEater: paradoxEater.receipt,
        paradoxExecution,
        solutionGenerated: false,
        jitGenerated: false,
        releaseAuthorized: false,
      });
      return;
    }
    const receipt = solveUniversally(submission, paradoxEater);
    const remoteVerifier = await submitConfiguredVerifier(submission, receipt);
    const sandboxVerification = await verifySolutionOnly(receipt.solution);
    res.status(200).json({
      ...receipt,
      paradoxExecution,
      remoteVerifier,
      sandboxVerification,
      learningAdmission: refuseUnverifiedLearningAdmission(submission.description),
    });
  } catch (error) {
    if (error instanceof UniversalSubmissionError) {
      res.status(error.code === "INPUT_TOO_LARGE" ? 413 : 400).json({
        state: error.code,
        error: error.message,
        externalSystemsContacted: false,
        persistedToNeon: false,
        releaseAuthorized: false,
      });
      return;
    }
    throw error;
  }
});

router.post("/kinetic/universal/acceptance", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const receipt = runUniversalAcceptance();
  // This legacy synthetic harness exercises synthesis contracts only. It does
  // not invoke the problem-conditioned paradox executors, so it cannot certify
  // a successful SOLVEX engine run or be reported as a passing execution.
  const cases = receipt.cases.map((item) => ({
    ...item,
    passed: false,
    observed: "PARADOX_EXECUTION_NOT_RUN",
  }));
  res.status(409).json({
    ...receipt,
    cases,
    state: "ENGINE_INTEGRITY_FAILURE",
    execution: "NOT_EXECUTED",
    reason: "The synthetic acceptance harness did not execute activated paradox pathways; it cannot certify a SOLVEX engine run.",
    executedAt: new Date().toISOString(),
    executionEnvironment: "KINETIC_SERVICE",
    releaseAuthorized: false,
    persistedToNeon: false,
  });
});

router.get("/kinetic/problems/:problemId", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const problemId = String(req.params.problemId ?? "");
  if (!/^PRB-[a-f0-9]{24}$/.test(problemId)) {
    res.status(400).json({ state: "INVALID_PROBLEM_ID" });
    return;
  }
  const receipt = readBackUniversalReceipt(problemId);
  if (!receipt) {
    res.status(404).json({
      state: "NOT_PERSISTED",
      persistence: "PROCESS_MEMORY_NOT_NEON",
      neon: "NOT_CONFIGURED",
      problemId,
    });
    return;
  }
  res.status(200).json(receipt);
});

// This endpoint runs only fixed, deterministic in-memory sandbox cases. It has
// no external-system access, persistence, production writes, or release authority.
// Keep it independently verifiable; authenticated execution remains on /kinetic/execute.
router.post("/kinetic/sap-saas-connector/acceptance", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const receipt = runAcceptanceReceipt();
  res.status(receipt.cases.every(item => item.passed) ? 200 : 409).json({
    ...receipt,
    executedAt: new Date().toISOString(),
    executionEnvironment: "KINETIC_SERVICE",
  });
});

router.get(["/", "/customer"], (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.type("html").send(customerWorkspacePage());
});

async function runCustomerProof(problem: { title: string; description: string; category: string }, supplied?: { solution?: unknown; solutionKind?: string; adapterNodeExecution?: Parameters<typeof sealCustomerProof>[0]["adapterNodeExecution"] }) {
  const paradoxEater = ingestWithParadoxEater(problem);
  const paradoxExecution = await executeActivatedParadoxes("tenant:customer-proof", paradoxEater.tetherNetwork);
  if (paradoxExecution.status !== "PARADOX_EXECUTION_COMPLETE") throw new ParadoxExecutionRequiredError(paradoxExecution);
  const universal = solveUniversally({ title: problem.title, description: problem.description, category: problem.category }, paradoxEater);

  const domainSolution = buildSapSaasIntegrationSolution(problem) ?? buildLateInvoiceSolution(problem) ?? buildSupplyChainRiskSolution(problem);
  const solution = supplied?.solution ?? domainSolution ?? { solutionKind: "CANDIDATE", recommendation: "No priced product is attached to this trial." };
  const mappedNodeIds = paradoxEater.tetherNetwork.domain_adapter
    ? [...new Set(Object.values(paradoxEater.tetherNetwork.domain_adapter.node_mappings ?? {}).flat())]
    : [];
  const adapterNodeExecution = supplied?.adapterNodeExecution ?? await runDeclaredNodeExecutions({
    tenantId: universal.tenantId,
    nodeIds: mappedNodeIds,
    basis: "EXPLICIT_DOMAIN_ADAPTER",
    execute: async (nodeId) => {
      const { DaisySubsystemExecutors } = await import("../../../../src/nodes/DaisySubsystemExecutors");
      return DaisySubsystemExecutors.getInstance().executeNode(nodeId);
    },
  });
  const sealed = await sealCustomerProof({
    problem,
    solution,
    solutionKind: typeof solution.solutionKind === "string" ? solution.solutionKind : "CANDIDATE",
    jitSource: universal.jitArtifact.source,
    jitSha256: universal.jitArtifact.sha256,
    adapterNodeExecution,
  });
  return { ...sealed, paradoxExecution };
}

router.post("/kinetic/proof-terminal", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const title = typeof req.body?.title === "string" ? req.body.title.trim() : "";
  const description = typeof req.body?.description === "string" ? req.body.description.trim() : "";
  const category = typeof req.body?.category === "string" ? req.body.category.trim() : "business";
  if (!title || !description) {
    res.status(400).json({ error: "title and description are required" });
    return;
  }
  if (title.length > 300 || description.length > 12000 || category.length > 80) {
    res.status(413).json({ error: "problem input exceeds supported length" });
    return;
  }
  try {
    const suppliedSolution = req.body?.solution && typeof req.body.solution === "object" ? {
      solution: req.body.solution,
      solutionKind: typeof req.body.solutionKind === "string" ? req.body.solutionKind : undefined,
      adapterNodeExecution: req.body.adapterNodeExecution,
    } : undefined;
    res.status(200).json(await runCustomerProof({ title, description, category }, suppliedSolution));
  } catch (error) {
    if (error instanceof ParadoxExecutionRequiredError) {
      res.status(409).json({ state: "ENGINE_INTEGRITY_FAILURE", paradoxExecution: error.receipt, solutionGenerated: false, jitGenerated: false, releaseAuthorized: false });
      return;
    }
    if (error instanceof UniversalSubmissionError) {
      res.status(400).json({ error: error.message });
      return;
    }
    throw error;
  }
});

router.post("/kinetic/jit-email", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const email = typeof req.body?.email === "string" ? req.body.email.trim() : "";
  const title = typeof req.body?.title === "string" ? req.body.title.trim() : "";
  const description = typeof req.body?.description === "string" ? req.body.description.trim() : "";
  const category = typeof req.body?.category === "string" ? req.body.category.trim() : "business";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) {
    res.status(400).json({ error: "a valid email is required", purchase: "NOT_A_PAID_SALE", paymentsEnabled: false });
    return;
  }
  if (!title || !description) {
    res.status(400).json({ error: "title and description are required", purchase: "NOT_A_PAID_SALE", paymentsEnabled: false });
    return;
  }
  try {
    const sealed = await runCustomerProof({ title, description, category });
    const delivery = await deliverProvedJit({
      email,
      proofPassed: sealed.terminalStatus === "PROOF_PASSED",
      jit: sealed.jit ? { sha256: sealed.jit.sha256, source: sealed.jit.source } : null,
    });
    const status = delivery.delivery === "SENT" ? 200 : delivery.delivery === "EMAIL_NOT_CONFIGURED" ? 503 : 409;
    res.status(status).json(delivery);
  } catch (error) {
    if (error instanceof ParadoxExecutionRequiredError) {
      res.status(409).json({ state: "ENGINE_INTEGRITY_FAILURE", paradoxExecution: error.receipt, delivery: "BLOCKED", purchase: "NOT_A_PAID_SALE", paymentsEnabled: false });
      return;
    }
    if (error instanceof UniversalSubmissionError) {
      res.status(400).json({ error: error.message, purchase: "NOT_A_PAID_SALE", paymentsEnabled: false });
      return;
    }
    throw error;
  }
});

router.post(["/kinetic/solve", "/kinetic/execute"], async (req, res) => {
  if (req.path === "/kinetic/execute") {
    const expected = process.env.SOLVEX_EXECUTION_TOKEN ?? "";
    const supplied = req.header("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
    const expectedBytes = Buffer.from(expected);
    const suppliedBytes = Buffer.from(supplied);
    if (!expected || expectedBytes.length !== suppliedBytes.length || !timingSafeEqual(expectedBytes, suppliedBytes)) {
      res.status(expected ? 401 : 503).json({ error: expected ? "unauthorized" : "authenticated execution is not configured" });
      return;
    }
  }
  const title = typeof req.body?.title === "string" ? req.body.title.trim() : "";
  const description = typeof req.body?.description === "string" ? req.body.description.trim() : "";
  const category = typeof req.body?.category === "string" ? req.body.category.trim() : "business";
  if (!title || !description) {
    res.status(400).json({ error: "title and description are required" });
    return;
  }
  if (title.length > 300 || description.length > 12000 || category.length > 80) {
    res.status(413).json({ error: "problem input exceeds supported length" });
    return;
  }

  const problem = { title, description, category };
  const rawHypotheses = req.body?.hypotheses;
  if (rawHypotheses !== undefined && (!Array.isArray(rawHypotheses) || rawHypotheses.length < 2 || rawHypotheses.length > 8 || rawHypotheses.some((h: any) =>
    !h || typeof h.id !== "string" || typeof h.label !== "string" || typeof h.statement !== "string" ||
    !Array.isArray(h.evidenceTokens) || h.evidenceTokens.length < 1 || h.evidenceTokens.length > 32 ||
    h.evidenceTokens.some((token: any) => typeof token !== "string" || token.length > 80) ||
    typeof h.provenance !== "string" || typeof h.evidenceUnit !== "string" || typeof h.disputedFeature !== "string"
  ))) {
    res.status(400).json({ error: "hypotheses must contain 2-8 claims with id, label, statement, evidenceTokens, provenance, evidenceUnit and disputedFeature" });
    return;
  }
  const hypotheses = (rawHypotheses ?? []) as Array<{ id: string; label: string; statement: string; evidenceTokens: string[]; provenance: string; evidenceUnit: string; disputedFeature: string }>;
  const input: ParadoxState = { title: `${title}\n\n${description}`, category, entropy: 0, ageMs: 0 };
  const heuristic = resolveHeuristic(input);
  const paradoxEater = ingestWithParadoxEater(problem, hypotheses);
  const tetherNetwork = paradoxEater.tetherNetwork;
  const paradoxExecution = await executeActivatedParadoxes(
    typeof req.body?.tenantId === "string" ? req.body.tenantId : "tenant:unspecified",
    tetherNetwork,
  );
  if (paradoxExecution.status !== "PARADOX_EXECUTION_COMPLETE") {
    res.status(409).json({
      state: "ENGINE_INTEGRITY_FAILURE",
      reason: "No solution synthesis is permitted unless every activated paradox executes through its problem-conditioned pathway.",
      paradoxEater: paradoxEater.receipt,
      paradoxExecution,
      solutionGenerated: false,
      jitGenerated: false,
      releaseAuthorized: false,
    });
    return;
  }
  let universalEngine;
  try {
    universalEngine = solveUniversally({
      title,
      description,
      category,
      tenantId: typeof req.body?.tenantId === "string" ? req.body.tenantId : undefined,
      objectives: Array.isArray(req.body?.objectives) ? req.body.objectives : undefined,
      constraints: Array.isArray(req.body?.constraints) ? req.body.constraints : undefined,
      stakeholders: Array.isArray(req.body?.stakeholders) ? req.body.stakeholders : undefined,
      affectedSystems: Array.isArray(req.body?.affectedSystems) ? req.body.affectedSystems : undefined,
      knownCauses: Array.isArray(req.body?.knownCauses) ? req.body.knownCauses : undefined,
      unknowns: Array.isArray(req.body?.unknowns) ? req.body.unknowns : undefined,
      evidenceReferences: Array.isArray(req.body?.evidenceReferences) ? req.body.evidenceReferences : undefined,
      financialImpact: typeof req.body?.financialImpact === "string" ? req.body.financialImpact : undefined,
      complianceConstraints: Array.isArray(req.body?.complianceConstraints) ? req.body.complianceConstraints : undefined,
      desiredOutcomes: Array.isArray(req.body?.desiredOutcomes) ? req.body.desiredOutcomes : undefined,
      hypotheses,
    }, paradoxEater);
  } catch (error) {
    if (error instanceof UniversalSubmissionError) {
      res.status(error.code === "INPUT_TOO_LARGE" ? 413 : 400).json({ error: error.message, state: error.code });
      return;
    }
    throw error;
  }
  const mappedNodeIds = tetherNetwork.domain_adapter
    ? [...new Set(Object.values(tetherNetwork.domain_adapter.node_mappings ?? {}).flat())]
    : [];
  const adapterNodeExecution = await runDeclaredNodeExecutions({
    tenantId: universalEngine.tenantId,
    nodeIds: mappedNodeIds,
    basis: "EXPLICIT_DOMAIN_ADAPTER",
    execute: async (nodeId) => {
      const { DaisySubsystemExecutors } = await import("../../../../src/nodes/DaisySubsystemExecutors");
      return DaisySubsystemExecutors.getInstance().executeNode(nodeId);
    },
  });
  // Bind the completed Kinetic/Tether execution trace to the existing 54-worker
  // shared-memory grid. Only digests and execution identifiers are broadcast;
  // worker responsiveness is coordination telemetry, never semantic proof.
  const tetherTraceDigest = createHash("sha256").update(JSON.stringify({
    contract: "SOLVEX_KINETIC_EXECUTION_TETHER_SYNC_V1",
    tenantIdSha256: createHash("sha256").update(universalEngine.tenantId).digest("hex"),
    problemId: universalEngine.problemId,
    selectedParadoxIds: paradoxExecution.executedParadoxIds,
    executedNodeIds: [...paradoxExecution.executedNodeIds, ...adapterNodeExecution.executedNodeIds].sort(),
    failedNodeIds: [...paradoxExecution.failedNodeIds, ...adapterNodeExecution.nodes.filter((node) => !node.executed).map((node) => node.nodeId)].sort(),
    paradoxTracks: paradoxExecution.tracks.map((track) => ({
      paradoxCode: track.paradoxCode,
      disposition: track.disposition,
      pathExecutionTrace: track.pathExecutionTrace,
      nodes: track.nodes.map((node) => ({
        nodeId: node.nodeId,
        inputSha256: node.inputSha256,
        outputSha256: node.outputSha256,
        evidenceSha256: node.evidenceSha256,
      })),
    })),
  })).digest("hex");
  const tetherSynchronization = await triggerConsensusProbe(tetherTraceDigest);
  const domainSolution = buildSapSaasIntegrationSolution(problem) ?? buildLateInvoiceSolution(problem) ?? buildSupplyChainRiskSolution(problem);
  const solution = domainSolution ?? {
    solutionKind: "EXPLORATORY_PROBLEM_ANALYSIS",
    recommendation: "This problem has not matched a validated domain playbook. Do not treat historical paradox matching as a factual solution.",
    problemRestatement: problem,
    analysisStatus: "DOMAIN_PLAYBOOK_NOT_AVAILABLE",
    exploratoryKernelOutput: heuristic,
    requiredNextInputs: ["Affected users and process", "Measured frequency and impact", "Current workflow and constraints", "Available evidence", "Success criteria"],
    evidenceStatus: "NOT_VERIFIED"
  };
  const creativeSolutionProtocol = {
    protocol: "SOLVEX_CREATIVE_SOLUTION_PROTOCOL",
    purpose: "Explore useful, original and testable alternatives without presenting novelty as proof.",
    stages: [
      "FRAME: restate the user's actual problem, affected parties, desired outcome and constraints.",
      "DIVERGE: generate materially different solution paths, including process, policy, product/software and operational alternatives where relevant.",
      "CHALLENGE: identify assumptions, counterexamples, unintended consequences, abuse paths and who could be harmed.",
      "HYPOTHESIZE: state the mechanism by which each candidate is expected to work and what evidence would support it.",
      "PROTOTYPE: define the smallest reversible test that can distinguish competing hypotheses.",
      "EVALUATE: compare feasibility, cost, time, risk, accessibility, maintainability and measurable impact.",
      "FALSIFY: define failure conditions and evidence that would disprove or invalidate the proposal.",
      "REFINE: preserve useful ideas, record rejected alternatives and reasons, and iterate only from observed results."
    ],
    requiredArtifacts: ["Problem statement", "Constraints and assumptions", "Distinct candidate alternatives", "Testable hypotheses", "Risks and mitigations", "Success measures", "Disproof/stop conditions", "Provenance and version history"],
    guardrails: ["Creativity does not override safety, law, permissions, evidence or human authorization.", "Do not fabricate sources, data, novelty, test results or user requirements.", "Prefer reversible experiments; consequential actions require explicit human approval.", "Preserve attribution, licensing and provenance for reused material."]
  };
  const solvexProtocolFramework = {
    governingPrinciples: [
      "Capability is not authority; authority is not authorization; authorization is not execution.",
      "Information is not evidence; evidence is not proof; proof must be independently checkable.",
      "Prove before power; humans authorize consequential actions.",
      "Fail closed when required evidence, permissions, validation or authorization is absent.",
      "No simulated success, fabricated transactions, self-certification or silent policy/permission changes."
    ],
    namedProtocols: [
      { name: "Crystal Clear Black Box Protocol", intent: "Make inputs, decisions, transformations, outputs, failures and provenance traceable.", runtimeStatus: "HASH_MANIFEST_PRESENT; SIGNATURE_AND_IMMUTABLE_STORAGE_NOT_ESTABLISHED" },
      { name: "Reversibility Protocol", intent: "Make changes reversible or define a tested recovery path before execution.", runtimeStatus: "POLICY_DECLARED; PER_ACTION_RECOVERY_ENFORCEMENT_NOT_CONNECTED" },
      { name: "Human Authorization Principle", intent: "Require explicit human approval for consequential or externally visible actions.", runtimeStatus: "DISTRIBUTION_BLOCKED; AUTHORIZATION_WORKFLOW_NOT_CONNECTED" },
      { name: "Fail-Closed Principle", intent: "Block action when mandatory checks fail or are unavailable.", runtimeStatus: "DISTRIBUTION_BLOCKED_ON_MISSING_PROOF_AND_AUTHORIZATION" },
      { name: "Audit Trail / Immutable Evidence", intent: "Preserve attributable, timestamped, tamper-evident records.", runtimeStatus: "HASHED_MANIFEST_ONLY; DURABLE_IMMUTABLE_LEDGER_NOT_CONNECTED" },
      { name: "MMTAI Protocol v2", intent: "Apply documented modular multi-track governance contracts.", runtimeStatus: "REFERENCE_ONLY_NOT_EXECUTED_BY_STANDALONE_KINETIC" },
      { name: "MMTAI Protocol v3", intent: "Apply documented multi-track coordination and control contracts.", runtimeStatus: "REFERENCE_ONLY_NOT_EXECUTED_BY_STANDALONE_KINETIC" },
      { name: "NOPOT Protocol", intent: "Preserve the user's named NOPOT governance constraints.", runtimeStatus: "REFERENCE_ONLY; EXECUTABLE_CONTRACT_NOT_CONNECTED" },
      { name: "21% Iris First Protocol", intent: "Preserve the user's named Iris-first prioritization protocol.", runtimeStatus: "REFERENCE_ONLY; EXECUTABLE_CONTRACT_NOT_CONNECTED" },
      { name: "Z3/SMT Formal Verification", intent: "Prove only explicitly encoded properties within the solver's stated model and bounds.", runtimeStatus: "NOT_CONNECTED_TO_THIS_STANDALONE_ROUTE" },
      { name: "46-gate verification framework", intent: "Treat gates as security/release checkpoints, not as a solution score.", runtimeStatus: "NOT_RUN_BY_THIS_STANDALONE_ROUTE" },
      { name: "120 paradox reasoning foundation", intent: "Use documented paradoxes as reasoning constraints, never as a score or proof.", runtimeStatus: "CONNECTED_THROUGH_PARADOX_EATER_AND_TETHER_BUBBLE_ROUTING; NOT_PROOF" },
      { name: "21-stage evidence lifecycle", intent: "Track evidence from intake through validation, review, authorization and verification.", runtimeStatus: "NOT_CONNECTED_TO_THIS_STANDALONE_ROUTE" }
    ],
    invariant: "A protocol name or declared policy is not evidence that its executable controls are connected, tested or passing."
  };
  const executionGuidelines = {
    productPurpose: "Infinite Space Solution Engine: accept a real problem, develop a factual solution, verify it against evidence and proof, then specify just-in-time software tailored to the actual organization.",
    architectureRules: [
      "Keep Kinetic as the SOLVEX solution engine; do not merge Daisy AI/OS or Daisy-only subsystems into this service.",
      "Keep the 120 paradox reasoning foundation distinct from the 46 security/release gates; neither is a solution score and 120 is not 46.",
      "Preserve tenant isolation and do not expose one customer's data, evidence, decisions or software specification to another tenant.",
      "Use only authorized first-party/custom implementation paths; do not call third-party AI model APIs or silently introduce external model providers.",
      "Generate just-in-time software specifications from the verified customer problem and constraints; do not present placeholders, mock files, demo artifacts or prebuilt sample output as production implementation.",
      "Keep payments, payment gateways, marketplace transactions and financial execution disabled in this Kinetic service.",
      "Do not ingest the operator's own infrastructure failures as the business problem unless the operator explicitly selects them as the problem to solve."
    ],
    decisionBoundaries: [
      "Separate problem facts, assumptions, hypotheses, evidence, independent proof and conclusions.",
      "Every material claim must retain provenance, timestamp, source and confidence/uncertainty; missing data stays UNKNOWN.",
      "Do not claim business efficacy, savings, ROI, causation or successful deployment without measured and independently checkable results.",
      "Do not execute external actions, modify customer systems, alter terms or distribute generated software without the required human authorization.",
      "Preserve an attributable audit record and a defined rollback/recovery path for consequential changes."
    ],
    currentStandaloneLimitations: [
      "The Kinetic resolver, Paradox Eater intake, 120-record paradox corpus, Tether Bubble routing, TetherSession selected-edge execution, and execution-trace synchronization with the 54-worker shared-memory grid are connected in this route. The worker grid reports deterministic responsiveness only; it is not independent semantic reasoning or factual proof. Activation is not execution, and catalog SMT execution is not factual proof.",
      "This standalone Kinetic route does not execute the full 46-gate framework or 21-stage evidence lifecycle; MMTAI v2/v3, NOPOT, and Iris First remain outside this route.",
      "Independent customer-evidence retrieval, durable immutable audit storage, and signed release authorization remain disconnected. This route invokes the existing structural verifier and records UNVERIFIED/BLOCKED; it does not invent 21 passed stages, a human review, or a signature. Neon problem-submission writes stay unwired unless a separately tested executor is given SOLVEX_ENTERPRISE_DATABASE_URL.",
      "The Daisy cognitive runtime / Daisy OS is not included; only the canonical 54-node registry is used as Tether routing targets."
    ]
  };
  const manifest = createCrystalClearManifest({ problem, solution });
  const sandboxVerification = await verifySolutionOnly(solution);
  const remoteVerifier = await submitConfiguredVerifier(problem, { solution });

  res.setHeader("Cache-Control", "no-store");
  res.json({
    success: true,
    creativeSolutionProtocol,
    solvexProtocolFramework,
    executionGuidelines,
    status: "SOLUTION_GENERATED_DISTRIBUTION_BLOCKED",
    verification: {
      status: "NOT_VERIFIED",
      evidenceChecked: false,
      independentProof: false,
      explanation: sandboxVerification.status === "ACCEPTED"
        ? "The Stage 6 verifier accepted the solution object alone. That acceptance is not independent customer-evidence proof, and distribution stays blocked."
        : "Kinetic generated a domain-specific candidate plan. The Stage 6 verifier did not accept it, and external evidence, independent verification, durable audit storage, and release authorization are not connected."
    },
    sandboxVerification,
    remoteVerifier,
    engine: { ...kernelStatus(), businessSolutionMode: domainSolution ? "DOMAIN_PLAYBOOK" : "EXPLORATORY_ONLY" },
    paradoxEater: paradoxEater.receipt,
    universalEngine: {
      contract: universalEngine.contract,
      problemId: universalEngine.problemId,
      jobId: universalEngine.jobId,
      classification: universalEngine.classification,
      domainAdapter: universalEngine.domainAdapter,
      paradoxesActivated: universalEngine.paradoxEater.activatedParadoxIds,
      jitArtifactSha256: universalEngine.jitArtifact.sha256,
      verification: universalEngine.verification,
      authorization: universalEngine.authorization,
      integrity: universalEngine.integrity,
      persistence: universalEngine.persistence,
    },
    paradoxExecution,
    adapterNodeExecution,
    tetherSynchronization,
    tetherNetwork,
    routingAssessment: heuristic,
    input: problem,
    solution,
    crystalClear: manifest
  });
});

export default router;

// Trigger live SAP Kinetic execution workflow; no runtime behavior change.
