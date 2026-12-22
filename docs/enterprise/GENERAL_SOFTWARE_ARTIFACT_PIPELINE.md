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

## Required next integration stages

1. Persist the manifest alongside the existing private enterprise artifact record, with forced tenant RLS and immutable digest binding.
2. Extend the worker's solution result from a JIT-only candidate to a typed artifact candidate while retaining the current JIT adapter for backward compatibility.
3. Add isolated build adapters by target (web/server first, then Android, desktop, iOS, embedded), each pinned to a reviewed builder image and reproducible build recipe.
4. Add independent artifact inspection and runtime tests; no customer source executes in the API process.
5. Connect verified artifact candidates to the separate marketplace draft/approval lifecycle. Publication and execution remain separate authorities.

## Non-claims

This slice does not make the system a universal compiler and does not mark any artifact as verified, deployable, purchasable, or marketplace-ready. It establishes the common contract needed to build those adapters without hard-coding the pipeline to JIT.
