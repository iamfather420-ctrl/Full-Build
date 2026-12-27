# Full-Build ↔ Solvex-Hub product delivery contract

Authoritative product, artifact, entitlement, and delivery surfaces live in **Full-Build** (`src/enterprise/*`).
Solvex-Hub (APK) is a **consumer** of those surfaces. It must not define a second marketplace or product registry.

## Lifecycle (no 21-stage re-run on delivery)

1. Completed solution job has 21 PASSED stage receipts + independent verifier attestation.
2. Marketplace candidate may be created (`ensureMarketplaceCandidateFromVerifiedJob`) — integrity-only until product correctness is separately verified and a server price is set.
3. Publication uses `approveMarketplaceListing` only when draft-ready, product-verified, and priced.
4. Published catalog is exposed at `GET /api/enterprise/marketplace/catalog` with `artifactSha256`, `evidenceBundleSha256`, `solutionJobId`, `priceCents`, `execution_authorized: false`.
5. Purchase entitlement is recorded only via `POST /api/enterprise/purchase-entitlements/verified` (`record_verified_software_purchase`). **No payment processor.**
6. Node-pack issuance requires a verified entitlement; responses always include `payments_enabled: false`.
7. APK may fetch published products and, when entitled, download or reference the artifact **only after** verifying `artifactSha256` against the bytes.
8. Delivery of an already-completed job must not re-dispatch the 21-stage pipeline.

## Required APK validation

Before install/use of any artifact the Hub client must:

- Confirm product `id` and `artifactSha256` from the authoritative catalog (or tenant entitlement projection).
- Hash local bytes with SHA-256 and refuse mismatch.
- Refuse products that are not `approvedForCommercialRelease`.
- Treat `execution_authorized: false` as authoritative: catalog visibility ≠ guest execution authority.

## Out of scope for Hub

- Payment capture (Stripe/PayPal)
- Guest Docker execution
- Stage re-execution
- Creating marketplace listings

## Payments

All Full-Build enterprise responses that touch purchase/node issuance set `payments_enabled: false`.
Guard: `scripts/assert-payments-disabled.mjs`.
