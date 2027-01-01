# SOLVEX Verified Solution Bundle (VSB) v1

Every marketplace package uses one predictable archive layout:

```text
verified-solution-bundle/
  marketplace_manifest.json
  README.md
  problem/
    problem-summary.md
    constraints.json
  solution/
    source/                 # included only for the purchased license
    binaries/               # built outputs, when available
    container/              # OCI image reference and digest, when available
    api/                    # OpenAPI contract, when applicable
  verification/
    manifest.json           # evidence index
    stage-receipts/         # immutable 21-stage receipts, redacted for buyer
    execution/
      runtime-receipt.json
      sample-output.txt
    tests/
      report.json
      coverage.json
    sbom/
      sbom.cdx.json
  delivery/
    checksums.sha256
    package-metadata.json
  LICENSE
```

## Manifest contract

The normative JSON Schema is `schemas/marketplace/verified-solution-bundle.schema.json`. The TypeScript runtime guard is `src/enterprise/verified-solution-bundle.ts`. Unknown keys fail closed. The manifest is emitted as `marketplace_manifest.json` at the archive root.

- IDs and version are stable; every file in `delivery.files` has a SHA-256 digest.
- The artifact and proof-bundle digests refer to exact immutable bytes.
- The signature is an Ed25519 signature from a configured custody key over canonical manifest bytes with the signature value omitted from the signed payload. Never place a placeholder signature in a release bundle.
- Missing runtime, coverage, memory, dependency or benchmark data is `null` or omitted. Do not estimate it and present it as measured.
- `VERIFIED_PASS` requires execution PASS, exact artifact and proof digests, and a valid signature. A runtime integrity-only attestation remains `INTEGRITY_ONLY`, not product correctness.
- A buyer-facing verification badge is derived from verified receipts, not from manifest text supplied by the generator.
- Public previews must be redacted and must not expose private source, credentials, tenant identifiers or storage object keys.
- A product is not publicly listed or commercially releasable merely because its bundle validates. Existing independent product-correctness verification, price, and separate OWNER/ADMIN publication approval remain mandatory.

## Buyer-facing listing projection

1. **Header and trust:** title, status derived from evidence, artifact SHA-256, measured runtime, and actual target stack.
2. **Problem and approach:** sanitized problem summary, constraints, architecture notes, algorithms and external dependencies.
3. **Proof preview:** measured benchmarks, test/coverage results, SBOM summary, and redacted sample output. Unknown metrics are shown as unavailable.
4. **License and delivery:** available license tiers, server-approved pricing, and the exact archive/container/API delivery reference.

## Batch backfill of historical jobs

The post-processor must read each historical job and its exact persisted source artifact, 21 stage receipts, JIT candidate, independent verifier record and test receipts. It may create a bundle with `PENDING` or `INTEGRITY_ONLY` status when evidence is incomplete. It must never fabricate execution, coverage, benchmarks, signatures, compatibility, prices, or a `VERIFIED_PASS` badge. Preserve original job IDs and receipts; any actual rerun receives a new job identity. The bundle generator is idempotent on tenant + source job + artifact digest.

## Status

This PR introduces the v1 manifest contract, runtime guard, tests and bundle specification. It does not yet wire bundle emission into the Kinetic artifact writer, marketplace ingestion, historical batch processor, or buyer UI. Those integrations must consume this exact contract and pass their own CI and end-to-end checks before claiming automatic marketplace population.
