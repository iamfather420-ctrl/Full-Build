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

The repository currently contains the Learning Bubble capture path, but its configured file store is a local JSON store and the capture path explicitly records candidates as unreviewed/ineligible. This change adds the promotion contract and test coverage; it does not pretend that historical production receipts have been read. The live historical sweep must read the configured persistent source per tenant, evaluate each record, and report candidate IDs and blockers. A capability becomes ACTIVE only after proof and authorization are present.

## Colossus vibration/noise record

Adaptive Thermal & Mechanical Stability is retained as a **candidate concept only** based on the historical Colossus vibration/noise problem. No measured outcome, independent verifier attestation, proof digest, licensing decision, or compatibility/regression evidence is present in the accessible repository history for that problem. It is therefore not marked ACTIVE and must not be represented as integrated until those source records are recovered and the gates pass.
