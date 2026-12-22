# SOLVEX Autonomous Verification and Software Family

## Purpose

Implement an autonomous verification layer in the existing SOLVEX engine and complete the software families that depend on it. This is an implementation contract, not a claim that the components are already complete.

## Product boundaries

- SOLVEX is the shared problem-solving, paradox-execution, evidence, verification, authorization, and JIT-generation foundation.
- Daisy AI OS remains a separate product built upon SOLVEX. Do not move Daisy UI OS or its runtime into the SOLVEX core.
- uarefake.com remains the public headquarters, product walkthrough, login, and marketplace surface.
- uarefake.space remains the protected customer terminal for intake, execution, verification, testing, evidence, and authorization.
- app-builder-workspace remains the APK workspace.
- These delivery surfaces reuse shared application modules and contracts; they are not separate engines.
- Preserve first-class AI_ON and AI_OFF operation. Both modes use the same SOLVEX verification, security, authorization, and evidence requirements.

## Execution lifecycle

1. Identify and normalize the problem.
2. Build the paradox architecture and record which paradoxes actually execute.
3. Develop the candidate solution.
4. Separate the problem, solution, and variables into a canonical verification packet.
5. Run independent verification against the exact packet and exact candidate artifact.
6. Issue an autonomous verdict: ACCEPTABLE, NOT_ACCEPTABLE, or UNPROVEN.
7. Generate purpose-built JIT software only when the solution verdict and authorization policy permit it.
8. Test the exact generated artifact in an isolated runtime.
9. Verify runtime behavior, security, tenant boundaries, provenance, and replay consistency.
10. Issue a final artifact certificate and delivery eligibility verdict.
11. Publish only artifacts that pass every mandatory gate and receive the required customer authorization.

## Autonomous Verification Framework (AVF)

AVF is a first-class engine component between solution generation and authorization/JIT generation. It must not treat pipeline completion, a sandbox launch, a matching hash, or an AI-generated explanation as proof of correctness.

### Verdicts

- ACCEPTABLE: every mandatory, applicable verification requirement has a valid, independently checkable passing receipt.
- NOT_ACCEPTABLE: at least one mandatory requirement has a reproducible failure or a violated invariant.
- UNPROVEN: evidence is absent, inconclusive, stale, unverifiable, or the required verifier did not execute.

UNPROVEN blocks acceptance and release. It is not silently converted to pass or treated as a human-review queue.

### Verification domains

1. Input provenance and canonicalization.
2. Paradox catalog selection and actual execution evidence.
3. Problem/solution/variable consistency and requirement coverage.
4. Formal logic, invariants, and machine-checkable proof validation.
5. Exact candidate artifact integrity and reproducible build provenance.
6. Static analysis, type/semantic checks, and dependency policy.
7. Isolated functional/runtime tests on the exact candidate bytes.
8. Factual claims and external evidence quality, freshness, and traceability.
9. Security, tenant isolation, permissions, policy, and threat-boundary checks.
10. Deterministic replay, regression, and cross-verifier agreement.
11. Certificate integrity, audit trail, and revocation/expiry handling.

### Certificate contract

Every completed AVF evaluation must produce a canonical, cryptographically bound certificate containing:
- certificate schema/version and unique ID;
- tenant, problem, job, and execution identifiers;
- exact hashes for input packet, solution, source artifact, JIT candidate, and test bundle where applicable;
- verifier identities and immutable verifier build/profile digests;
- per-domain receipt IDs, verdicts, timestamps, evidence references, and failure reasons;
- missing evidence and explicitly unverified claims;
- final verdict and policy version;
- authorization status kept separate from technical acceptability;
- signature, issuance time, expiry/revocation state, and replay protection.

A certificate must never claim external factual truth merely because internal structure or hashes validate. Hashes establish identity/integrity, not correctness.

## Software families to implement

Implement these as distinct capabilities on the shared SOLVEX foundation, with clear contracts and no duplicated engine:

- Wish Engine: convert a stated desired outcome into explicit constraints, feasibility conditions, dependencies, and testable acceptance criteria.
- Reality Search: discover and rank relevant evidence, resources, constraints, and candidate paths; preserve source provenance and uncertainty.
- Reality Simulator: model candidate paths against explicit assumptions and variables; report scenarios and uncertainty, not fabricated certainty.
- Reality Compiler: translate an accepted, verified plan into executable specifications and purpose-built software artifacts.
- Possibility Discovery: enumerate and evaluate candidate solution spaces, including trade-offs and constraints, before selecting a path.
- Soul Ring: preserve the user's declared intent, context, and invariant constraints as a traceable intent contract; do not treat it as authority or permission.
- Cabal Coffers: implement the named resource/value accounting and allocation capability only against explicit user-defined semantics and auditable inputs; do not infer financial or token behavior from the name.
- Purpose-built business/JIT software: generated per approved problem, with separate artifact verification, runtime tests, tenant binding, and release authorization.
- Daisy AI OS: remain a separate product consuming SOLVEX capabilities through stable, authorized interfaces.

## Required invariants

- Capability != Authority != Authorization != Execution.
- Information != Evidence != Proof.
- Prove Before Power.
- A catalog entry is not an executed paradox.
- A passing pipeline is not proof that the resulting solution is acceptable.
- A verifier cannot authorize its own release.
- No mandatory check may be waived by AI_ON/AI_OFF mode.
- No human review is required for the ordinary automated verdict path; exceptions requiring customer consent or legally reserved human authorization remain explicit authorization gates, not technical-verification steps.
- Fail closed when mandatory evidence or independent verifier configuration is missing.

## Delivery sequence

1. Map the existing Full-Build verification, proof, sandbox, receipt, signing, and enterprise job lifecycle. Reuse working components; do not create a parallel verification stack.
2. Implement AVF schemas, deterministic verdict aggregation, independent receipt verification, signed certificate issuance, persistence, and replay protection.
3. Integrate AVF into the existing solution pipeline before JIT generation and into the post-generation artifact lifecycle.
4. Add adversarial tests: missing receipts, false paradox execution claims, stale evidence, mismatched artifact hashes, forged signatures, replay, cross-tenant receipt substitution, verifier outage, and contradictory verdicts.
5. Implement the software-family contracts and services in dependency order: intent/constraints (Soul Ring + Wish Engine), evidence discovery (Reality Search), possibility enumeration (Possibility Discovery), scenario evaluation (Reality Simulator), verified specification compilation (Reality Compiler), then purpose-built JIT/business software.
6. Connect Daisy AI OS and the three delivery surfaces through shared versioned contracts without merging their product boundaries.
7. Run unit, integration, security, replay, and deployment verification. Promote only after the actual test and runtime receipts pass.

## Known implementation boundary

This document establishes the requested architecture and acceptance contract. It does not assert that the software-family modules, AVF integration, production certificates, or deployments are complete. Each capability must be implemented and supported by test/runtime evidence before being marked complete.
