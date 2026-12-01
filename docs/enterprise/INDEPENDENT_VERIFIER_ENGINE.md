# Independent enterprise verifier integrity engine

## Implemented source boundary

`src/enterprise/independent-verifier.ts` is an independent, side-effect-free integrity checker. It recomputes the source SHA-256 from the actual bytes, canonicalizes and hashes the full 21-receipt evidence bundle, validates every receipt, enforces exact stage order and source binding, requires two distinct identities, and requires two distinct immutable worker/verifier image digests.

Its successful state is deliberately `INTEGRITY_VALID_REVIEW_REQUIRED`, never `VERIFIED`. This checker does not establish semantic correctness of the solution, independently reproduce all 21 domain operations, issue a cryptographic attestation, or authorize release. The worker's evidence may still be false or incomplete even when its bytes and receipts are internally consistent.

## Tests

The test suite covers source tampering, receipt tampering, missing/duplicate/reordered/non-passing stages, worker self-verification, shared runtime image, mutable image tags, unknown receipt fields, and canonical hash stability. CI runs these tests independently from the worker-executor and attestation-boundary suites.

## Runtime and production limitations

This is a pure verifier engine and CI test boundary, not a deployed verifier service. It does not read a queue, fetch artifacts, access a database, hold signing keys, or listen on a network port. The production verifier must run in a separately supervised, isolated process with a separately issued identity and credential value, retrieve artifacts tenant-scoped, independently recompute evidence, and submit a signed attestation only after signing-key custody is verified.

Do not configure the verifier to reuse the worker's identity or credential. Do not treat this integrity result as semantic proof. Keep production dispatch and release blocked until the separately deployed verifier, real domain re-execution, credential separation, key custody, persistence, and operational recovery are independently demonstrated.
