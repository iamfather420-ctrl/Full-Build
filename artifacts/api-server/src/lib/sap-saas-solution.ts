export type SapSaasProblem = { title: string; description: string; category: string };

export function buildSapSaasIntegrationSolution(problem: SapSaasProblem) {
  const source = (problem.title + " " + problem.description + " " + problem.category).toLowerCase();
  const sapConnector = [
    /\bsap\b/.test(source),
    /\bsaas\b/.test(source),
    /bi[- ]directional|bidirectional/.test(source),
    /integration|connector/.test(source),
    /schema|mapping|sales.?order|payload/.test(source),
  ].every(Boolean);
  if (!sapConnector) return null;

  return {
    solutionKind: "B2B_SAP_ON_PREM_SAAS_BIDIRECTIONAL_CONNECTOR",
    recommendation: "Build a tenant-isolated anti-corruption middleware layer with a versioned canonical sales-order model, explicit SAP-to-SaaS and SaaS-to-SAP adapters, and a non-production payload verification sandbox. Keep the on-premises connection customer-controlled; do not expose SAP directly to the public internet.",
    diagnosis: {
      problem: "A custom bi-directional integration is a contractual dependency between a legacy SAP On-Prem ERP and a vendor SaaS platform.",
      rootCauseHypotheses: [
        { cause: "Schema and semantic mismatch", test: "Collect both API specifications and representative redacted payloads; enumerate field, unit, enum, date, decimal, nullability and code-list differences." },
        { cause: "On-premises network boundary", test: "Confirm the customer's approved private connectivity pattern, firewall ownership, SAP Cloud Connector or customer-managed gateway, and outbound allowlist." },
        { cause: "Transaction and conflict semantics", test: "Identify system of record per field, update ordering, concurrency tokens, duplicate delivery behavior, and conflict owner." },
        { cause: "Operational acceptance gap", test: "Agree reconciliation, monitoring, replay, recovery, security and support acceptance criteria before production cutover." }
      ],
      evidenceStatus: "HYPOTHESES_TO_VALIDATE_WITH_CUSTOMER_ARTIFACTS"
    },
    architecture: {
      pattern: "Tenant-scoped serverless middleware with customer-managed private SAP ingress/egress",
      components: [
        { name: "SAP connectivity edge", responsibility: "Customer-approved SAP Cloud Connector or private gateway; TLS/mTLS; allowlisted routes; no public SAP exposure." },
        { name: "API ingress and identity", responsibility: "Validate SaaS OAuth client credentials and SAP technical identity; bind every request to a tenant; enforce least privilege." },
        { name: "Canonical order service", responsibility: "Normalize SAP OData and SaaS payloads into a versioned canonical sales-order schema." },
        { name: "Mapping registry", responsibility: "Store tenant-specific, versioned field maps, code lists, units, date rules and system-of-record ownership." },
        { name: "Delivery orchestration", responsibility: "Use durable queue/outbox, idempotency keys, bounded retries, dead-letter quarantine and controlled replay." },
        { name: "Reconciliation and audit", responsibility: "Compare source/target business keys and versions; retain digests, timestamps, mapping version and outcome without logging secrets or unnecessary personal data." },
        { name: "Verification sandbox", responsibility: "Run schema, transformation, boundary, replay and round-trip tests against synthetic or customer-redacted fixtures; no production writes." }
      ],
      dataFlow: [
        "SAP change event or bounded polling -> private customer gateway -> authenticated middleware ingress.",
        "Validate tenant, schema version, business key and source version -> normalize -> verify canonical payload -> enqueue idempotent delivery.",
        "SaaS API response -> validate acknowledgement and version -> record reconciliation receipt.",
        "Reverse direction uses the same canonical model with an independently versioned SaaS-to-SAP mapping.",
        "Conflicts, unknown fields and repeated failures go to quarantine for accountable human resolution."
      ],
      networkConstraint: "A serverless public function cannot be assumed to reach an on-prem SAP network. Customer-approved private connectivity or a customer-managed SAP Cloud Connector/gateway is a prerequisite."
    },
    canonicalContract: {
      entity: "SalesOrder",
      fields: ["salesOrderId", "customerId", "customerPurchaseOrder", "currency", "requestedDeliveryDate", "items[].lineId", "items[].materialId", "items[].quantity", "items[].unit", "items[].netAmount"],
      invariants: ["Preserve source business keys and line identifiers.", "Use explicit ISO currency and normalized date representations.", "Reject unknown fields until a reviewed mapping version exists.", "Never silently round monetary values or convert units without an approved rule.", "Record mapping version and source/target version for every delivery."]
    },
    reliabilityAndSecurity: {
      delivery: ["At-least-once transport with idempotent processing; do not claim exactly-once delivery.", "Exponential backoff with bounded attempts and jitter.", "Dead-letter quarantine and human-approved replay.", "Optimistic concurrency using source version/ETag where supported.", "Periodic reconciliation between SAP and SaaS business keys and versions."],
      security: ["Per-tenant credentials in an approved secret manager; no secrets in source, payload receipts or logs.", "TLS in transit and encryption at rest for any retained data.", "Separate SAP and SaaS service identities with least privilege.", "Tenant-scoped authorization and row/object isolation.", "Redact sensitive fields from diagnostic logs; define retention and deletion policy.", "Human approval required for production cutover, mapping promotion and replay of disputed records."]
    },
    jitSoftware: {
      modules: ["SAP OData adapter", "SaaS REST adapter", "Canonical schema and mapping registry", "Tenant identity and credential broker", "Queue/outbox and retry worker", "Dead-letter review console", "Payload verification sandbox", "Reconciliation dashboard", "Append-only application audit events"],
      entities: ["Tenant", "EndpointProfile", "CredentialReference", "SchemaVersion", "MappingVersion", "SalesOrder", "SalesOrderLine", "DeliveryAttempt", "IdempotencyRecord", "ConflictCase", "ReconciliationResult", "AuditEvent"],
      roles: [
        { role: "Integration administrator", permissions: ["configure endpoint references", "propose mappings", "view health"] },
        { role: "Business data owner", permissions: ["approve field ownership", "resolve business conflicts", "approve replay"] },
        { role: "Security administrator", permissions: ["approve identities and network policy", "rotate credentials", "review access logs"] },
        { role: "Auditor", permissions: ["read redacted audit and reconciliation evidence"] }
      ],
      workflows: ["Schema discovery and mapping approval", "Sandbox validation", "Controlled pilot with synthetic/redacted data", "Human-approved production cutover", "Continuous reconciliation and alerting", "Quarantine, correction and approved replay", "Rollback to prior mapping version"]
    },
    acceptanceTests: [
      "Round-trip a representative SAP sales order through canonical SaaS form and back while preserving order and line identifiers.",
      "Reject missing required fields, unknown fields, invalid dates, invalid currencies, negative amounts and unsupported precision.",
      "Verify equivalent payloads with reordered JSON object keys produce the same canonical digest.",
      "Submit the same idempotency key twice and prove the second delivery does not create a duplicate business transaction.",
      "Deliver events out of order and prove stale source versions cannot overwrite newer target state.",
      "Simulate timeout after target acceptance and prove replay reconciles before retrying a non-idempotent operation.",
      "Prove tenant A cannot read tenant B mappings, credentials, payloads or reconciliation receipts.",
      "Verify secrets and configured sensitive fields are redacted from logs and error responses.",
      "Prove an unknown field or unresolved business conflict is quarantined and cannot be auto-promoted.",
      "Prove rollback restores the prior mapping version without deleting the audit history."
    ],
    financialAssessment: {
      customerProvided: { stuckAnnualContractUsd: 150000, estimatedInternalDevelopmentCostUsd: 50000, estimatedBottleneckWeeks: 6 },
      proposedCommercialModel: { upfrontUsd: 15000, monthlyUsd: 2500, firstYearTotalUsd: 45000 },
      arithmetic: { firstYearPriceVsInternalBuildEstimateDifferenceUsd: 5000, firstYearPriceAsPercentOfAtRiskArr: 30 },
      qualification: "The $150,000 ARR is at risk, not proven recoverable revenue. The $50,000 internal build cost and six-week delay are customer-provided estimates. The $45,000 first-year price is arithmetic from the proposed terms, not a validated ROI or savings claim."
    },
    rollout: [
      "Discovery: obtain SAP OData service metadata, SaaS OpenAPI spec, redacted examples, field ownership, identity model and private network design.",
      "Mapping: approve canonical schema, field maps, code lists, units, dates, decimals and conflict policy.",
      "Sandbox: run positive, negative, replay, concurrency, security and tenant-isolation cases.",
      "Pilot: process a limited, customer-authorized non-production dataset and reconcile both systems.",
      "Production: require security sign-off, business-owner approval, rollback drill and change window before enabling writes."
    ],
    verificationStatus: "TECHNICAL_SANDBOX_IMPLEMENTED; CUSTOMER_SCHEMAS_AND_LIVE_CONNECTIVITY_NOT_VERIFIED",
    releaseAuthorization: "BLOCKED_PENDING_CUSTOMER_APPROVAL_AND_PRODUCTION_SECURITY_REVIEW"
  };
}
