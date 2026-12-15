# Repository Agent Instructions

These instructions apply to work in this repository. They are project guidance, not a persona, system prompt, or authorization to operate external systems.

## Product boundaries

- **SOLVEX** is the Infinite Space Solution Engine. Do not describe SOLVEX itself as an AI product or conflate its identity with Daisy.
- **Daisy Haminja** is a separate AI/UI/OS project that also has source material in this repository. Keep Daisy-specific code, assets, build workflows, and documentation separate from SOLVEX unless a task explicitly requires an integration.
- Do not import instructions, scripts, workflows, dependencies, or runtime assumptions from Manus or another external agent platform. Use only repository-owned implementation and explicitly configured services.

## SOLVEX execution model

Preserve the existing ordered 21-stage pipeline as three consecutive groups:

1. Stages 1–7
2. Stages 8–14
3. Stages 15–21

A single submitted problem must retain its identity, tenant scope, source digest, and evidence chain through all stages. Do not replace the pipeline with a direct endpoint call that bypasses the ordered stage runner.

- Run the paradox engine as part of the problem flow. A zero-paradox execution is not a successful solution.
- Keep problem data, proposed solution, and variables distinct at their defined boundaries.
- Verification must be independent of solution generation. Do not convert a generated result into proof merely by labeling it verified.
- Persist ordered, source-bound, tenant-bound stage receipts. Never manufacture, rewrite, or hand-edit evidence to create a pass.
- JIT artifacts must be built from the verified solution, bound to the expected source digest, durably persisted, and tested before any delivery eligibility.
- Preserve the fail-closed rules: **Capability ≠ Authority ≠ Authorization ≠ Execution** and **information ≠ evidence ≠ proof**.
- Keep purchase, payment, publication, and release disabled unless their explicit independent authorization gates pass.

## Safety and change control

- Do not change production databases, production services, credentials, DNS, domains, or deployment configuration unless the task explicitly authorizes that exact change.
- Use isolated disposable resources for experiments. Never point an experiment at production data.
- Do not expose, copy into logs, or commit secrets, private keys, access tokens, connection strings, or customer data.
- Do not weaken tenant isolation, signature validation, source-digest checks, replay protection, artifact verification, or authorization predicates to make a test pass.
- Prefer the smallest targeted change. Preserve unrelated working behavior and Daisy assets.
- Before migrations or schema changes, inspect the actual target, migration history, and role/privilege requirements. Do not assume a migration has or has not run.
- Do not claim a deployment, test, stage, artifact, verification, or release succeeded without a current observable receipt proving it.

## Validation

- Read the relevant implementation, tests, migrations, and workflow before editing.
- Add or update focused tests for behavior changes.
- Run the repository's documented checks and report exactly which checks ran and their outcomes.
- Distinguish unit/regression tests from live integration, tenant-isolation, runtime, independent-verification, and production-readiness evidence.
- If a required service, credential, sandbox, or independent verifier is unavailable, leave the corresponding gate blocked and state the precise missing prerequisite.

## Repository hygiene

- Treat committed source, migrations, tests, and workflows as authoritative; do not rely on stale generated artifacts or assumptions from prior sessions.
- Keep changes scoped to the requested product and workflow.
- Do not add autonomous tethering, Termux extraction, recursive transfer, or self-modification behavior unless a specific task explicitly requests it and the implementation is reviewed for safety.
