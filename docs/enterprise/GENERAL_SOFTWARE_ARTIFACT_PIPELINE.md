# General software artifact pipeline — first implementation slice

This change introduces a typed, tenant/job-bound artifact manifest for software outputs beyond JIT source snippets.

## Supported product families

- Web applications
- Mobile applications
- Desktop applications
- API services
- Libraries
- CLI tools
- Automations
- Data pipelines
- Firmware

Targets and package formats are explicit enums. The contract binds the artifact to a tenant, solution job, source digest, build-recipe digest, exact artifact digest, byte size, content type, and optional relative entrypoint.

## Trust boundary

The manifest validator is metadata validation only. It does not execute customer code, install packages, publish products, or grant execution authority. It rejects customer-supplied execution/publication/marketplace authority and proof fields. Exact stored bytes must be checked against both SHA-256 and declared size.

The existing private artifact store currently accepts ZIP, JSON, and opaque binary objects up to 20 MiB. This contract does not claim that every enumerated package format has a working compiler, packager, platform signer, or deployment adapter.

## Integration status

- The private metadata schema and tenant-bound persistence function are implemented in this branch; migration 0024 is not applied to production.
- The authenticated remote-worker result protocol now accepts an optional typed manifest plus exact base64 artifact bytes. The control plane validates the manifest, canonical base64, byte size, and SHA-256, re-verifies the completed signed dispatch, checks the tenant/job/source binding and 21 passed stage receipts, then stores only a private candidate.
- Legacy JIT-only worker responses remain supported. If no typed artifact is returned, the response explicitly reports `NOT_PROVIDED_BY_BUILDER`; it does not relabel the JIT source as a web/mobile/desktop product.
- Returned artifact bytes and manifest are stripped from the customer-facing result. The response reports persistence only; verification, execution authority, and publication remain false.

## Remaining implementation stages

1. Add isolated build adapters by target (web/server first, then Android, desktop, iOS, embedded), each pinned to a reviewed builder image and reproducible build recipe. The current worker does not yet produce the optional typed artifact payload.
2. Add independent artifact inspection and runtime tests; no customer source executes in the API process.
3. Apply migration 0024 only through the production migration workflow after schema/grant review and verification.
4. Connect independently verified artifacts to the separate marketplace draft/approval lifecycle. Publication and execution remain separate authorities.

## Non-claims

This slice does not make the system a universal compiler and does not mark any artifact as verified, deployable, purchasable, or marketplace-ready. It establishes the common contract needed to build those adapters without hard-coding the pipeline to JIT.
