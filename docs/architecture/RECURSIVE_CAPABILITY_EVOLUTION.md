# Recursive Capability Evolution

**Status:** implementation framework added; no historical customer capability is declared active by this document.

SOLVEX must learn from its historical problem/solution records. A reusable capability discovered in a resolved problem is extracted from its customer-specific context, assessed independently, and integrated into the shared engine when it passes the full promotion contract.

## Lifecycle

1. Read historical problem/solution receipts from their tenant-isolated source.
2. Extract a sanitized candidate. Retain tenant partition hashes and source digests, not raw tenant identifiers or customer payloads.
3. Require an executed paradox track and executed node evidence. A candidate from an intake-only, zero-execution, failed, or customer-specific path remains blocked.
4. Require independent verification with a verifier identity and proof digest; regression, security, and compatibility PASS; authorized licensing; clear conflict review; and a demonstrated reusable benefit.
5. Require a separate explicit integration authorization.
6. Write the capability to the shared-engine registry with source provenance and authorization reference.
7. Run the engine's full regression and integrity suite before activating the capability in production.

## Non-negotiable boundaries

- Capability is not authority; authority is not authorization; authorization is not execution.
- A content hash, local smoke test, routing result, or sandbox receipt alone is not independent proof.
- Customer data must not be copied into the shared engine. Only sanitized capability definitions and evidence references may cross the tenant boundary.
- No automatic promotion from a customer run. Extraction may be automatic; integration is gated.
- Existing 120 paradox contracts and 54-node topology are not modified by capability extraction.
- Daisy AI OS, UI OS, and customer-facing surfaces are outside this change.

## Historical sweep

A read-only audit of the connected production Neon database found:

- 31 historical problem submissions and 30 solution jobs.
- 630 persisted stage receipts; 16 jobs are `REVIEW_REQUIRED` and 14 are `BLOCKED`.
- 15 private solution artifacts and 15 private JIT candidate artifacts.
- 30 customer decisions recorded as `CUSTOMER_ACCEPTED_FOR_TRIAL`. This authorizes customer trial, not proof of solution correctness.
- 0 independent verifier receipts, 0 integrity assessments, 0 customer-test receipts, and 0 marketplace candidates.

The stage-14 receipt is explicitly named "First-Party Engine Evidence Receipt Verification (External Claim Truth Unverified)". A passed 21-stage pipeline therefore does not establish an independently verified customer outcome. The private S3 artifacts were visible by metadata and digest, but their contents could not be retrieved through the connected read tools in this audit. No capability is promoted based on titles, stage counts, hashes, or trial authorization alone.

The existing Learning Bubble capture path records unreviewed candidates as ineligible, and its file store is not the live Neon registry. This PR adds the capability extraction/promotion contract and regression tests; it does not claim that the historical production sweep has completed or that the capability registry is already wired into production. The next runtime step is a tenant-scoped artifact reader that loads each exact artifact by tenant, verifies its digest, extracts sanitized reusable capability candidates, and stores the candidates in a durable shared-engine registry.

## Colossus vibration/noise record

No Colossus/vibration problem was present in the Neon problem-submission history. The historical Colossus record remains outside this database record set. PR #300's one-off Colossus noise/vibration harness explicitly asserted 120 triggers considered and zero nodes invoked; that harness is not an executed solution and cannot substantiate a reusable capability. The original Colossus solution receipt still needs to be located separately. Adaptive Thermal & Mechanical Stability is therefore a **candidate concept only**; it has no accessible measured outcome, independent verifier attestation, proof digest, licensing decision, or compatibility/regression evidence, so it is not marked ACTIVE.
