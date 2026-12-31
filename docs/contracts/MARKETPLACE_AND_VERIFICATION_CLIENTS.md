# Customer-surface contracts

Customers never call Full-Build by product name. The hidden backend exposes two customer-safe surfaces:

- Marketplace browsing and acquisition: `https://uarefake.com`
- Problem submission and verification: `https://uarefake.space`
- Android app: same backend records, CORS origins `https://localhost`, `capacitor://localhost`, `ionic://localhost`

This contract is the single catalog source for `.com`, `.space`, and Android. CORS allows only those origins. Responses omit internal service names, tenant identifiers, object keys, and infrastructure details. Product descriptions come from the stored problem title/description. Execution remains unauthorized in every customer response.

## uarefake.com marketplace

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/api/enterprise/marketplace/catalog` | public | Published products only |
| GET | `/api/enterprise/marketplace/products?q=&category=&platform=` | public | Discovery, search, filters |
| GET | `/api/enterprise/marketplace/products/:productId` | public | Product detail and version history |

Public product fields: `id`, `slug`, `name`, `description`, `category`, `platform`, `priceCents`, `currency`, `artifactSha256`, `evidenceSha256`, `verified`, `availability`, `productPageUrl` (`.com`), `verificationPageUrl` (`.space`), `executionAuthorized: false`.

`GET /catalog` and `GET /products` read the same canonical published records. A product appears only after a passing independent verdict, terminal-verifiable status, an owner-approved pricing-policy version, and a configured license. Until the proposed pricing policy is approved, verified products stay unpublished with `PRICING_POLICY_NOT_APPROVED`. Until the owner configures a license, publication stays blocked with `LICENSE_POLICY_NOT_APPROVED`.

Prices come only from `config/marketplace/pricing-policy.proposed-2026-12-30.json`. The backend never invents a price. An approved nonprofit entitlement sets the tenant charge to 0; the listed price stays the policy-derived amount.

## Persistence

Verified artifacts and canonical product records persist source job, version, checksum, and provenance. Migration `packages/db/migrations/0035_marketplace_canonical_lifecycle.sql` is additive and is never auto-applied. Applying it to production requires owner approval.

Lifecycle writes are idempotent for the same tenant, job, and artifact digest. Duplicate product rows for one job are rejected. Version history is append-only. A verified update cannot overwrite a published product until the new artifact independently verifies. Withdrawal removes a product from the public catalog. Rollback restores a previously verified persisted version. A successful independent verifier attestation is not reported as a completed marketplace handoff until the canonical lifecycle record is durably written. If that write fails, the attestation remains durable and the request returns `MARKETPLACE_LIFECYCLE_HANDOFF_FAILED`; retrying the same signed attestation reuses its idempotent verification record and retries canonical persistence.

## uarefake.space verification

All routes require the existing tenant session. Tenant identity is taken from the session, never from the client.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/enterprise/solution-jobs/:jobId/verification` | Status, checksum, provenance, execution, checks, verdict, computed price |
| GET | `/api/enterprise/solution-jobs/:jobId/verification/evidence` | Evidence bundle for the exact artifact |
| POST | `/api/enterprise/solution-jobs/:jobId/verification/reverify` | Re-run isolated execution and independent verification |
| GET | `/api/enterprise/marketplace/verification-candidates` | Tenant-scoped list of lifecycle records |

The terminal UI is a separate `solvex-terminal-ui` change. This backend contract is ready for that client.

## Lifecycle order

generate → persist artifact → independent verify → terminal-verifiable → priced → eligibility → marketplace

Publication remains blocked while the pricing policy is `PENDING_OWNER_APPROVAL` or the license policy is unset. Automatic publication occurs only when admission passes.
