export interface KineticProblem {
  title: string;
  description: string;
  category: string;
}

/**
 * A bounded operating-design adapter for enterprise third-party/software
 * supply-chain risk. It produces a candidate architecture, never evidence,
 * a supplier verdict, a compliance certification, or production authorization.
 */
export function buildSupplyChainRiskSolution(problem: KineticProblem) {
  const source = `${problem.title} ${problem.description} ${problem.category}`.toLowerCase();
  const relevant =
    /supply.?chain|third.?party|fourth.?party|supplier|vendor/.test(source) &&
    /(cyber|software|security|dependency|resilien|risk|provider)/.test(source);
  if (!relevant) return null;

  return {
    solutionKind: "B2B_THIRD_PARTY_SUPPLY_CHAIN_RESILIENCE_OPERATING_SYSTEM",
    recommendation:
      "Establish an evidence-led supplier dependency and resilience control plane: map critical business services to suppliers and fourth parties, attach provenance-qualified evidence to each relationship, prioritize by business impact and concentration, and route remediation through accountable human owners. Start with a bounded pilot; do not infer supplier compromise from missing or stale records.",
    diagnosis: {
      problem: "The organization cannot consistently connect supplier and fourth-party dependencies to critical business services, data access, operational privileges, incident impact and tested recovery options.",
      rootCauseHypotheses: [
        { cause: "Fragmented supplier and service inventories", signals: ["Procurement, security, legal and operations maintain inconsistent records", "Supplier records cannot be joined to business services or process owners"], test: "Select a sample of critical services and reconcile procurement, CMDB, identity, contract and continuity records; record unmatched entities and conflicting identifiers." },
        { cause: "Opaque subcontractor and shared-provider dependencies", signals: ["Direct suppliers do not disclose complete fourth-party chains", "Multiple critical services rely on the same cloud, identity, network or managed-service provider"], test: "Request contractually permitted dependency attestations and corroborate them against architecture records; mark undisclosed edges UNKNOWN rather than assuming no dependency." },
        { cause: "Evidence freshness and provenance failure", signals: ["Questionnaires lack timestamps, source lineage or expiry", "Supplier self-attestations are treated as equivalent to independent evidence"], test: "For each critical relationship, record source, collector, timestamp, scope, expiry, corroboration and dispute state; sample independently verifiable claims." },
        { cause: "Risk ratings are disconnected from business impact", signals: ["Questionnaire scores dominate tiering", "Ratings omit service criticality, privilege, substitutability and recovery time"], test: "Recalculate a pilot tier using documented impact, data/access, concentration, incident evidence, alternatives and recovery objectives; compare and explain changes." },
        { cause: "Incident response lacks dependency-aware ownership", signals: ["External advisories cannot be mapped quickly to affected internal services", "No named business owner or recovery checkpoint exists"], test: "Run a tabletop with a clearly labelled hypothetical supplier event; measure time to identify potentially affected services, assign an owner and document uncertainty." }
      ],
      evidenceStatus: "HYPOTHESES_TO_VALIDATE_WITH_CUSTOMER_RECORDS; NO_CUSTOMER_ASSET_OR_SUPPLIER_EVIDENCE_PROVIDED"
    },
    operatingPlan: [
      { step: 1, name: "Create the tenant-scoped dependency register", actions: ["Establish canonical records for Supplier, FourthParty, ProductOrService, BusinessProcess, DataClass, AccessGrant, Contract, EvidenceItem, Incident, RecoveryOption and AccountableOwner.", "Connect supplier → service → process edges and record relationship type, validity period, source and confidence state.", "Capture hosting region, data classes, privileged access, subcontractors, contract owner, business owner, criticality and exit constraints.", "Represent unknown, disputed and stale edges explicitly; never convert missing data into a clean bill of health."], owner: "Third-party risk lead with procurement, architecture and business service owners", targetMetric: "Critical services with a traceable supplier/service dependency record" },
      { step: 2, name: "Qualify evidence before scoring risk", actions: ["Store each claim with source identity, source type, collection method, timestamp, scope, expiry, integrity digest, corroboration links and dispute status.", "Separate supplier assertion, contract statement, independent assessment, public advisory and internal telemetry as distinct evidence classes.", "Apply freshness rules by evidence type and criticality; expired evidence becomes STALE, not PASS.", "Require a second source or documented exception for high-impact claims; preserve conflicting claims rather than silently choosing one."], owner: "Evidence operations and independent assurance", targetMetric: "Critical dependency claims with current, provenance-qualified and corroborated evidence" },
      { step: 3, name: "Prioritize by service impact and concentration", actions: ["Use a transparent tiering rubric across business impact, data sensitivity, privilege, dependency depth, shared-provider concentration, credible incident evidence, substitutability and recovery time.", "Show factor-level contributions, missing inputs and uncertainty; do not collapse them into an opaque questionnaire score.", "Run explainable what-if scenarios for loss of a shared provider, region, identity service or critical software component.", "Keep risk tier provisional until required customer-specific evidence is present and reviewed."], owner: "Enterprise risk committee with service owners", targetMetric: "Critical services with reviewed, explainable and evidence-backed tiers" },
      { step: 4, name: "Connect incident intelligence to internal dependencies", actions: ["Ingest only authorized, licensed advisories and customer-provided telemetry; retain source identifiers and publication/update times.", "Match affected products, versions, provider identities and regions against the dependency register with explainable match reasons.", "Route possible matches to a human triage queue; distinguish CONFIRMED, POSSIBLE, NO_MATCH and UNKNOWN.", "Require an analyst to validate scope before containment, notification or supplier escalation; do not automatically block access or accuse a supplier."], owner: "Security operations with service owners", targetMetric: "Elapsed time from verified advisory intake to reviewed affected-service assessment" },
      { step: 5, name: "Test resilience and exit options", actions: ["For each critical dependency, document an alternative provider or an explicit no-alternative condition, transition steps, data portability, contract constraints and owner.", "Validate backup restoration, manual workarounds, recovery time objective and recovery point objective through controlled tests.", "Run tabletop scenarios for supplier outage, compromise, region loss and fourth-party concentration; record decisions, gaps and follow-up owners.", "Do not mark an exit plan tested until a dated exercise produces retained evidence."], owner: "Business continuity and technology operations", targetMetric: "Critical dependencies with exercised recovery and viable exit evidence" },
      { step: 6, name: "Govern remediation and review exceptions", actions: ["Create remediation cases with severity rationale, evidence links, accountable owner, due date, proposed control and residual-risk decision.", "Require authorized human approval for access changes, supplier restrictions, contract action, external disclosure or production changes.", "Provide appeal and dispute handling for suppliers and internal owners; preserve the original claim and the resolution history.", "Review stale evidence, unknown edges, concentration hot spots and overdue actions on a fixed cadence."], owner: "Named risk owner and authorized governance body", targetMetric: "Priority remediation actions with an accountable owner and recorded disposition" }
    ],
    softwareSpecification: {
      product: "Supplier Dependency & Resilience Control Plane",
      modules: [
        "Tenant-scoped supplier and fourth-party registry",
        "Supplier-to-service-to-business-process dependency graph",
        "Evidence provenance, freshness, corroboration and dispute ledger",
        "Explainable criticality and concentration analysis",
        "Authorized advisory and internal-telemetry matching queue",
        "Incident triage, ownership and recovery workflow",
        "Exit-plan, backup and tabletop evidence tracker",
        "Human approval, exception and audit console"
      ],
      coreEntities: ["Tenant", "Supplier", "FourthParty", "Service", "BusinessProcess", "DataClass", "AccessGrant", "Contract", "DependencyEdge", "EvidenceItem", "Advisory", "IncidentCase", "RiskAssessment", "RecoveryOption", "RemediationCase", "Approval", "AuditEvent"],
      roles: [
        { role: "TenantAdministrator", permissions: ["manage tenant configuration", "assign roles", "view tenant audit"] },
        { role: "ThirdPartyRiskAnalyst", permissions: ["manage supplier records", "attach evidence", "propose risk tier", "open remediation case"] },
        { role: "ServiceOwner", permissions: ["attest service dependencies", "review impact", "own recovery actions"] },
        { role: "EvidenceReviewer", permissions: ["review provenance", "corroborate or dispute claims", "mark evidence stale"] },
        { role: "Approver", permissions: ["approve or reject consequential remediation", "record residual-risk acceptance"] },
        { role: "AuditorReadOnly", permissions: ["read scoped evidence and audit history"] }
      ],
      keyRules: [
        "Every record and graph edge is tenant-scoped; tenant identity is derived from authenticated server context, never accepted from an untrusted client field.",
        "A supplier assertion is not independent evidence; a hash is not a signature; a signature is not proof of factual truth.",
        "Unknown, stale, conflicting and disputed values remain explicit and cannot silently become PASS.",
        "A public advisory match is a triage signal, not proof that the tenant or supplier is affected.",
        "No supplier scanning, probing, outreach, access blocking, contract termination, external disclosure or production modification occurs in this candidate workflow.",
        "All consequential actions require attributable human authorization and a durable audit record.",
        "Risk tier calculations expose inputs, weights, missing values and version; no unvalidated score is presented as probability."
      ],
      integrations: [
        "Customer-authorized CMDB and service catalog exports",
        "Procurement and contract-management records",
        "Identity and access-management inventory",
        "Authorized vulnerability/advisory feeds",
        "Customer-provided security telemetry and incident records",
        "Backup, disaster-recovery and business-continuity evidence"
      ],
      deploymentAssumptions: [
        "Single-tenant pilot first; prove tenant isolation before multi-tenant rollout.",
        "Read-only ingestion and export-based integrations initially; no write access to production systems.",
        "Encrypt data in transit and at rest; enforce least privilege, retention limits and purpose limitation.",
        "Keep secrets and customer evidence out of logs; use tenant-scoped access controls and auditable exports."
      ],
      acceptanceTests: [
        "A user from Tenant A cannot read, modify, search or infer Tenant B supplier, evidence, incident or audit records.",
        "An expired questionnaire is marked STALE and cannot satisfy a current-evidence requirement.",
        "Conflicting supplier and independent assessor claims remain separately visible with provenance and a human dispute state.",
        "An unknown fourth-party edge remains UNKNOWN and is included in uncertainty and concentration reporting.",
        "A false-positive advisory/product match is rejected by a human reviewer and retained with the reason; it triggers no automated containment.",
        "Two critical services sharing one provider produce an explainable concentration scenario without inventing loss probabilities.",
        "A recovery plan cannot be marked TESTED without a dated exercise record and outcome evidence.",
        "A proposed supplier restriction or production change cannot execute without an authorized human approval record.",
        "Every risk-tier result can be reproduced from its versioned inputs and factor-level explanation."
      ]
    },
    measurement: {
      baselineRequired: ["Critical business service inventory and owners", "Supplier and fourth-party records", "Current dependency edges and source lineage", "Data/access/privilege classification", "Incident/advisory history", "Recovery objectives and exercise records", "Current remediation ownership and ageing"],
      metrics: [
        { name: "Verified dependency coverage", numerator: "Critical services with all material supplier/service edges supported by current reviewed evidence", denominator: "All in-scope critical services" },
        { name: "Evidence freshness", numerator: "In-scope evidence items within their approved validity window", denominator: "All in-scope evidence items requiring freshness control" },
        { name: "Independent corroboration", numerator: "High-impact dependency claims corroborated by an independent source", denominator: "All high-impact dependency claims" },
        { name: "Incident assessment latency", numerator: "Elapsed time from verified advisory intake to human-reviewed affected-service disposition", denominator: "Each verified advisory in the measurement period" },
        { name: "Concentration exposure", numerator: "Critical services dependent on a shared provider or failure domain", denominator: "All in-scope critical services" },
        { name: "Tested recovery coverage", numerator: "Critical dependencies with current, evidenced recovery or exit exercise", denominator: "All critical dependencies requiring recovery plans" },
        { name: "Ownership coverage", numerator: "Priority findings with an accepted accountable owner and due date", denominator: "All priority findings" }
      ],
      evaluation: "Establish the customer's baseline before rollout. Report numerator, denominator, exclusions, age distribution and unknown coverage. Compare the same service cohort over a defined period; do not invent ROI, breach probability, savings or causal impact."
    },
    validationPlan: [
      "Select a small, representative set of critical business services and reconcile supplier, contract, CMDB and access records.",
      "Have service owners validate dependency edges and explicitly label unknown fourth parties.",
      "Run evidence-freshness and conflicting-claim tests against a controlled dataset.",
      "Run an advisory-matching tabletop with seeded true-positive and false-positive cases; verify human disposition and no automatic action.",
      "Run tenant-isolation tests using two disposable tenants before any customer data is loaded.",
      "Exercise one recovery or exit scenario and retain dated evidence before claiming resilience coverage."
    ],
    assumptionsAndConstraints: [
      "No named enterprise, supplier inventory, contract set, internal telemetry or incident data was supplied; customer-specific exposure is UNKNOWN.",
      "The public 65% survey statistic supports the existence of a broad industry challenge only; it does not establish an individual company's exposure.",
      "No supplier is represented as compromised or non-compliant.",
      "No legal, regulatory or certification conclusion is made.",
      "This is an operating-design candidate, not a deployed customer integration or independently verified resolution."
    ],
    evidenceStatus: "PUBLIC_CONTEXT_ONLY; CUSTOMER_SPECIFIC_EVIDENCE_NOT_ATTACHED",
    releaseStatus: "CANDIDATE_ONLY_REQUIRES_CUSTOMER_EVIDENCE_AND_HUMAN_REVIEW"
  };
}
