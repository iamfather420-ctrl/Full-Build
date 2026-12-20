# Verified marketplace handoff

## Event and candidate lifecycle

A signed independent verifier attestation with verdict `VERIFIED` is persisted only after the exact tenant/job/source/evidence bundle is re-read and all 21 persisted stage receipts and the stored artifact digest match. The API then idempotently creates one tenant-scoped marketplace candidate for that job.

The current independent verifier contract is explicitly **integrity-only**. Its assessment reports `factual_verdict=UNVERIFIED`; it does not establish that the generated software is factually correct or suitable for commercial release. Therefore the automatically created candidate records:

- `verification_scope=INTEGRITY_ONLY`
- `product_correctness_state=UNVERIFIED`
- `status=DRAFT_PENDING_PRODUCT_VERIFICATION`

This is a seller-side draft candidate, not a verified sale listing. It must move to `DRAFT_READY` through a separate signed product-correctness verification path before a human publication approval can succeed. It is never returned by the public catalog.

## API

- `GET /api/enterprise/marketplace/catalog` — public projection of published products only.
- `GET /api/enterprise/marketplace/candidates` — candidates for the authenticated active tenant.
- `PATCH /api/enterprise/marketplace/candidates/:candidateId/pricing` — OWNER/ADMIN pricing metadata on a pending or ready draft; does not publish.
- `POST /api/enterprise/marketplace/candidates/:candidateId/publication-approval` — separate OWNER/ADMIN publication decision. The database function rejects candidates unless product correctness is independently VERIFIED and a positive server-set price exists.

The public projection contains no tenant identifier, source bytes, private object key, or verifier credentials. It returns only records with `status=PUBLISHED`, `product_correctness_state=VERIFIED`, and a positive price.

## Authority boundaries

- Candidate creation does not publish, sell, deploy, or execute software.
- Integrity attestation is not factual/product correctness proof.
- Publication approval is distinct from solution-job human review.
- Execution authorization is always false in catalog responses.
- No client-supplied tenant ID, role, digest, or approval is trusted.

## Required before the catalog can contain a product

1. Implement and deploy a separate product-correctness verifier contract that signs a verdict over the exact immutable JIT candidate bytes, test suite/results, runtime policy digest, and evidence manifest. The existing integrity verifier cannot be relabeled as this verifier.
2. Persist and independently verify that product-correctness attestation, then transition the candidate's correctness state through a server-only, signed-verifier path.
3. Apply and reconcile the enterprise migrations on the intended database with a migration ledger, backup/restore evidence, and least-privilege runtime grants.
4. Wire both `uarefake.com` and the APK to this exact public catalog API; do not keep independent hardcoded product catalogs.
5. Run CI, two-tenant isolation tests, and an end-to-end completion → candidate → correctness verification → separate approval → public catalog readback test.

No production migration, secret change, or deployment is performed by this source change.
