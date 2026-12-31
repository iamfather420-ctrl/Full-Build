# SLVX-VAL-004 Registry Adapter

## Scope

This adapter produces a read-only structural snapshot of the authoritative SOLVEX catalogs. It checks catalog identity and counts; it does not execute the production pipeline, invoke nodes, inject faults, authorize execution, or attest to runtime correctness.

## Canonical inventory checks

- 54 registered DN nodes, including DN-36 as a policy interlock.
- 120 paradox cases: 88 DFRL and 32 DH.
- 46 system gates: 45 sequential gates plus the separate GATE-46 closure.
- 21 pipeline-stage gates and 21 production stages.
- Stage 14 label drift is surfaced as a warning rather than silently equated.

## Evidence boundary

The output scope is `CATALOG_STRUCTURE_ONLY`; runtime execution remains `NOT_EVALUATED`. Passing these checks establishes only that the imported catalog structures satisfy the tested inventory contract. It is not a 21-stage execution receipt, proof of a solution, marketplace eligibility, or production authorization.

## Verification

Run `bun run test:slvx-val-004-adapter`. The full enterprise CI job must also pass against the current main branch before merge.