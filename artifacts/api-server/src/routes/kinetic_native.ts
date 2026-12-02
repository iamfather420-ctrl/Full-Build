import { Router } from "express";
import { resolveHeuristic, kernelStatus, type ParadoxState } from "../lib/heuristic-kernel";
import { createCrystalClearManifest } from "../lib/crystal-clear-gate";

const router = Router();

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
router.post("/kinetic/solve", async (req, res) => {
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
  const input: ParadoxState = { title: `${title}\n\n${description}`, category, entropy: 0, ageMs: 0 };
  const heuristic = resolveHeuristic(input);
  const domainSolution = buildLateInvoiceSolution(problem);
  const solution = domainSolution ?? {
    solutionKind: "EXPLORATORY_PROBLEM_ANALYSIS",
    recommendation: "This problem has not matched a validated domain playbook. Do not treat historical paradox matching as a factual solution.",
    problemRestatement: problem,
    analysisStatus: "DOMAIN_PLAYBOOK_NOT_AVAILABLE",
    exploratoryKernelOutput: heuristic,
    requiredNextInputs: ["Affected users and process", "Measured frequency and impact", "Current workflow and constraints", "Available evidence", "Success criteria"],
    evidenceStatus: "NOT_VERIFIED"
  };
  const manifest = createCrystalClearManifest({ problem, solution });

  res.setHeader("Cache-Control", "no-store");
  res.json({
    success: true,
    status: "SOLUTION_GENERATED_DISTRIBUTION_BLOCKED",
    verification: {
      status: "NOT_VERIFIED",
      evidenceChecked: false,
      independentProof: false,
      explanation: "Kinetic generated a domain-specific candidate plan. External evidence, business baseline validation, independent verification, durable immutable audit storage, and release authorization are not connected."
    },
    engine: { ...kernelStatus(), businessSolutionMode: domainSolution ? "DOMAIN_PLAYBOOK" : "EXPLORATORY_ONLY" },
    input: problem,
    solution,
    crystalClear: manifest
  });
});

export default router;
