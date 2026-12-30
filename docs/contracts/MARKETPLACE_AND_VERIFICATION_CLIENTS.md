# Customer-surface contracts

Customers never call Full-Build by product name. The hidden backend exposes two customer-safe surfaces:

- Marketplace browsing and acquisition: `https://uarefake.com`
- Problem submission and verification: `https://uarefake.space`
- Android app: same backend records, CORS origins `https://localhost`, `capacitor://localhost`, `ionic://localhost`

CORS allows only those origins. Responses omit internal service names, tenant identifiers, object keys, and infrastructure details. Product descriptions come from the stored problem title/description. Execution remains unauthorized in every customer response.

## uarefake.com marketplace

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/api/enterprise/marketplace/catalog` | public | Published products only |
| GET | `/api/enterprise/marketplace/products?q=&category=&platform=` | public | Discovery, search, filters |
| GET | `/api/enterprise/marketplace/products/:productId` | public | Product detail and version history |

Public product fields: `id`, `slug`, `name`, `description`, `category`, `platform`, `priceCents`, `currency`, `artifactSha256`, `evidenceSha256`, `verified`, `availability`, `productPageUrl` (`.com`), `verificationPageUrl` (`.space`), `executionAuthorized: false`.

A product appears only after independent verification, terminal-verifiable status, an owner-approved pricing-policy version, and a configured license. Until the proposed pricing policy is approved, verified products stay unpublished.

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

generate → independent verify → terminal-verifiable → priced → marketplace

Publication remains blocked while the pricing policy is `PENDING_OWNER_APPROVAL` or the license policy is unset.
