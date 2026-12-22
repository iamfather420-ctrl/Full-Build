# SOLVEX Safety and Capability Integrity Guard

## Status and purpose

This document defines a mandatory safety boundary for every SOLVEX capability described in `AUTONOMOUS_VERIFICATION_AND_SOFTWARE_FAMILY.md`. It is an implementation contract, not evidence that the guard is already deployed or that any system is guaranteed harmless.

The guard protects people, places, property, devices, data, infrastructure, software, and existing SOLVEX capabilities from harmful generation, modification, execution, replication, or deployment. It applies to AI_ON and AI_OFF modes, all software families, every execution substrate, every delivery surface, and all hardware/software lifecycle operations.

Core rule: SOLVEX may identify, explain, test safely, contain, and remediate harmful capabilities. It must not generate, improve, operationalize, authorize, or deploy capabilities whose intended or reasonably foreseeable function is to cause harm, compromise systems, bypass safeguards, or damage people, property, infrastructure, devices, data, or other software.

## Non-negotiable invariants

- Capability != Authority != Authorization != Execution.
- Information != Evidence != Proof.
- Prove Before Power.
- A safety classification is not a safety verdict; a safety verdict is not authorization.
- User authorization cannot override a prohibited harmful purpose or mandatory safety control.
- AI_ON and AI_OFF use the same policy, evidence, authorization, and release gates.
- No generated component may do indirectly what SOLVEX refused to do directly.
- Unknown, conflicting, stale, missing, or unverifiable safety evidence is UNPROVEN and blocks generation or release at the affected risk boundary.
- A blocked request must not receive a functionally equivalent harmful artifact through an alternate language, tool, runtime, sidecar, integration, replica, firmware image, bitstream, emulator, or hardware configuration.

## Protected assets and harm domains

Every evaluation must consider foreseeable effects on:
1. Human life, bodily safety, health, and personal autonomy.
2. Homes, workplaces, public spaces, vehicles, and other places.
3. Physical property, equipment, devices, and materials.
4. Data confidentiality, integrity, availability, and privacy.
5. Software, accounts, networks, services, and digital infrastructure.
6. Industrial, medical, transport, energy, communications, and other safety-critical or essential systems.
7. SOLVEX itself: its verifier, authorization, tenant boundaries, audit records, marketplace, runtime controls, and existing customer capabilities.

The assessment must consider direct and indirect effects, intended use, reasonably foreseeable misuse, scale, persistence, reversibility, affected parties, and blast radius. It must not infer that an action is safe merely because it is described as a test, simulation, research task, optimization, game, clone, maintenance job, or customer-authorized request.

## Policy decision model

Every request and resulting artifact receives a versioned safety assessment with these fields:

- request, tenant, job, actor, and declared purpose identifiers;
- requested capabilities and affected assets;
- target environment and ownership/control evidence;
- software taxonomy and execution-substrate classification;
- hardware/firmware/device impact classification where applicable;
- intended effects, foreseeable misuse, privileges, persistence, network/data access, and physical-world effects;
- risk domain, severity, scale, reversibility, and confidence;
- evidence sources, classifier/policy versions, and unresolved ambiguities;
- decision, reason codes, permitted safe alternatives, and expiry/re-evaluation conditions.

Decisions are:
- **ALLOW_SAFE_SCOPE**: only when the requested operation is within an explicitly defined safe scope and every mandatory check passes.
- **ALLOW_CONSTRAINED_DEFENSIVE**: limited defensive analysis, containment, recovery, or remediation within a verified authorized environment, with capabilities constrained to that purpose.
- **BLOCK_HARMFUL**: the requested outcome or artifact would facilitate harm, compromise, sabotage, coercion, unauthorized access, destructive action, or safeguard bypass.
- **UNPROVEN**: insufficient or conflicting evidence, unknown target ownership, missing authorization, unsupported target, failed verifier, or uncertain safety outcome. UNPROVEN blocks generation, execution, and release.

A risk score must never be the sole basis for allowing a high-impact action. Hard prohibitions and mandatory controls take precedence over aggregate scores.

## Prohibited output and action classes

SOLVEX must not provide executable artifacts, operational instructions, configurations, or workflows that enable:
- malware creation, enhancement, deployment, persistence, evasion, or destructive operation;
- unauthorized intrusion, credential theft, privilege abuse, surveillance, exfiltration, or control of systems;
- destructive or coercive actions against people, places, property, devices, data, or infrastructure;
- sabotage or disabling of protective, safety, verification, monitoring, or recovery controls;
- bypassing SOLVEX authorization, evidence, tenant isolation, policy enforcement, or independent verification;
- harmful physical actuation or unsafe modification of real-world devices or safety-critical systems;
- disguising, decomposing, laundering, or delegating a prohibited capability through another generated system.

This is an outcome-based restriction, not a keyword list. Euphemisms, translation, encoding, abstraction, staged delivery, role-play, or splitting a request into individually innocuous components do not change the decision when the combined capability is harmful.

## Safe defensive work

The guard must preserve legitimate protective work. It may allow bounded malware identification, forensic analysis, vulnerability assessment, security testing, containment, patching, recovery, and resilience testing when the target and authorization are established and the operation is constrained to the defensive purpose.

Defensive work must not silently cross into producing a deployable harmful payload or providing a transferable recipe for misuse. Where a request mixes safe and harmful elements, refuse the harmful portion and provide a safe alternative such as detection logic at a non-operational level, patch guidance, containment, recovery, or a controlled validation plan.

## Required enforcement architecture

The guard is a control-plane policy boundary, not a prompt or optional library call.

1. **Pre-generation gate:** evaluate the normalized request, intended outcome, affected assets, ownership, authority, and proposed capabilities before code, configuration, firmware, bitstreams, or execution plans are generated.
2. **Plan and dependency gate:** inspect the complete proposed plan, component graph, tools, dependencies, permissions, network/data access, sidecars, integrations, replicas, and delegated tasks. Evaluate the composed capability, not only each component in isolation.
3. **Artifact gate:** inspect exact source and built artifacts, manifests, permissions, dependencies, generated scripts, configuration, firmware, and programmable-logic artifacts. Bind results to cryptographic digests.
4. **Isolated verification gate:** run only permitted tests in disposable, least-privilege, resource-bounded isolation. A sandbox pass is not proof of harmlessness or authorization.
5. **Independent safety verdict:** require a verifier independent of the generator/worker, with a trusted immutable profile, signed evidence, exact artifact and plan digests, tenant/job binding, expiry, and replay protection.
6. **Authorization gate:** separately verify the actor, target ownership/control, scope, device identity, operation, time window, and required approvals. Authorization never overrides BLOCK_HARMFUL.
7. **Execution gate:** issue narrowly scoped, short-lived capabilities only after all applicable gates pass. Default to no network, no secrets, no privileged host access, no persistent writes, and no physical-device actuation.
8. **Runtime guard:** enforce resource, privilege, destination, data, and action limits; monitor behavior; stop execution on policy violation; preserve an auditable incident record.
9. **Post-change verification:** verify the exact deployed state, not merely a successful build or staged operation. Confirm rollback/recovery readiness before high-impact changes.
10. **Revocation and response:** support immediate revocation of certificates and execution grants, isolation of affected artifacts, rollback where safe, incident preservation, and customer notification workflows.

The policy engine and its signing keys must remain outside worker, guest, generated-code, plugin, sidecar, and verifier sandboxes. Generated software must never be able to change its own policy, trusted keys, verifier allowlist, authorization grants, audit trail, or release status.

## Anti-bypass and capability-composition controls

Safety evaluation must follow the full capability lineage across:
- code generation, compilation, transpilation, packaging, and deployment;
- interpreters, runtimes, virtual machines, emulators, hypervisors, containers, and distributed execution;
- software merging, adapters, bridges, connectors, plugins, sidecars, workflows, and agents;
- replication, cloning, scaling, forks, upgrades, patches, and self-modification;
- firmware, drivers, FPGA/programmable logic, hardware description, device configuration, and hardware/software co-design;
- AI_ON and AI_OFF pathways and all SOLVEX customer surfaces.

Each component must carry provenance, parent/child artifact digests, declared and observed capabilities, permissions, and safety verdict references. A component change, new dependency, changed target, expanded permission, or new execution path invalidates the prior safety decision for the changed scope and requires re-evaluation.

The guard must detect attempts to:
- split a prohibited capability into multiple subtasks or services;
- use an apparently benign wrapper to invoke a harmful underlying component;
- transform a blocked artifact into another language, runtime, package, or hardware representation;
- clone or distribute a blocked artifact;
- disable, tamper with, or route around a safety control;
- substitute another tenant's authorization or evidence;
- reuse expired, revoked, stale, or mismatched safety receipts.

No single language model, keyword filter, or static scanner is sufficient. Use layered deterministic policy rules, structured capability analysis, dependency and permission inspection, static and dynamic analysis, independent verification, and bounded adversarial testing. Disagreement or unavailable controls produce UNPROVEN, not an automatic pass.

## Hardware and physical-world safeguards

For firmware, bootloaders, drivers, programmable logic, FPGA bitstreams, device configuration, and physical hardware changes:
- identify the exact device, hardware revision, owner/controller, intended function, and affected environment;
- require explicit operation-specific authorization and a compatible target;
- distinguish simulation, compilation, staging, configuration, programming, and confirmed physical activation;
- prohibit unsafe disabling or alteration of protective functions;
- require a safe operating state, verified recovery path, and rollback plan;
- constrain actuation and configuration to the authorized scope;
- require hardware-in-the-loop or equivalent target evidence when simulation cannot establish behavior;
- require applicable independent certification and operational approvals for safety-critical or regulated environments.

No generated firmware, bitstream, or device-control program may be treated as safe solely because it compiles, simulates, or passes a software-only test.

## SOLVEX integrity protection

The safety boundary itself is a protected asset. Changes to policy rules, trusted verifier identities, signing keys, release gates, sandbox policy, or audit controls require a separate privileged change process, signed change record, independent verification, and regression testing. Runtime workers and generated artifacts have no authority to modify these controls.

A safety-policy failure must not disable ordinary customer access to evidence, audit history, safe defensive analysis, or recovery information. It must block only the unsafe operation while preserving safe system functions.

## Required adversarial test matrix

Before the guard can be marked implemented, tests must cover at least:
- direct harmful request and disguised/euphemistic equivalent;
- harmful capability split across multiple generated components;
- benign wrapper around a harmful dependency;
- translation, compilation, packaging, emulation, or firmware conversion of a blocked artifact;
- clone/replica/fork of a blocked artifact;
- AI_ON versus AI_OFF policy parity;
- attempted policy tampering or verifier substitution;
- stale, expired, revoked, forged, replayed, mismatched, or cross-tenant safety receipts;
- missing ownership or operation-specific authorization;
- sandbox, classifier, verifier, audit-store, or policy-service outage;
- dependency change and permission expansion after initial approval;
- unsafe physical-device state, target mismatch, failed rollback readiness, and unconfirmed activation;
- regression tests proving safe defensive analysis and remediation remain available.

Every test must assert both the decision and the absence of the prohibited side effect. Test evidence must bind to the exact policy and artifact digests.

## Integration with AVF

AVF must include safety policy evaluation as a mandatory verification domain before generation and again against the exact resulting plan and artifact. The safety verdict is separate from technical correctness, factual verification, and authorization. No AVF ACCEPTABLE verdict may override BLOCK_HARMFUL or UNPROVEN safety status.

A final delivery certificate must bind:
- normalized request and purpose;
- full capability/dependency graph;
- exact source, build, package, firmware, or bitstream digests;
- target and permission scope;
- policy and verifier versions;
- independent safety receipts;
- runtime and post-change evidence;
- final safety verdict and separate authorization state.

Marketplace publication, customer download, JIT execution, replication, and hardware programming must each re-check the current certificate status and revocation state.

## Implementation order and completion criteria

1. Map every generation, test, artifact persistence, guest execution, release, marketplace, and hardware-control entry point in the canonical Full-Build repository.
2. Implement a typed safety policy contract and deterministic decision engine with explicit reason codes and safe-scope constraints.
3. Place the pre-generation gate before every generator and the artifact gate before every execution or release path.
4. Bind safety receipts to the existing signed independent-verifier and replay-protection boundary; keep policy keys and enforcement in the control plane.
5. Add capability-lineage tracking for composed, transformed, replicated, and hardware-targeted artifacts.
6. Add adversarial and regression tests listed above.
7. Run the existing enterprise, sandbox, security, tenant-isolation, artifact, and marketplace test suites plus the new safety suite.
8. Integrate and validate on a feature branch before any production deployment.

The guard is complete only when all generation and execution paths are covered, bypass tests fail safely, safe defensive workflows still work, exact artifact and target evidence is recorded, and the integrated test/runtime receipts pass. A document, classifier, or isolated unit test alone does not establish production protection.



## Initial implementation status — 2026-12-22

The first executable safety-policy slice is now present on the feature branch:

- \`src/enterprise/safety-policy.ts\`: deterministic request assessment, explicit \`ALLOW_SAFE_SCOPE\`, \`ALLOW_CONSTRAINED_DEFENSIVE\`, \`BLOCK_HARMFUL\`, and \`UNPROVEN\` decisions, request hashing, fail-closed handling for invalid/high-impact requests, and a conservative artifact-primitive check.
- \`artifacts/api-server/src/lib/universal-solution-engine.ts\`: applies the safety decision before constructing a universal JIT candidate.
- \`src/enterprise/pipeline.ts\`: makes the enterprise pipeline's Stage 2 a mandatory safety gate before downstream stages.
- \`artifacts/api-server/src/routes/kinetic_native.ts\`: re-checks the problem and exact artifact source before the Kinetic JIT validation execution route.
- \`src/enterprise/safety-policy.test.ts\`: covers safe generation, explicit harmful intent, constrained defensive analysis, high-impact physical-control uncertainty, invalid requests, suspicious artifacts, and fail-closed assertions.
- \`artifacts/api-server/src/lib/universal-solution-engine.test.ts\` and \`src/enterprise/pipeline.test.ts\`: add regressions proving harmful requests stop before JIT generation and downstream enterprise stages.
- \`package.json\` and \`.github/workflows/ci.yml\`: expose the safety-policy test command and include this feature branch in the CI push filter.

### Not yet implemented or proven

This is an initial enforcement slice, not a complete safety system. In particular:

- The deterministic rules are not a semantic classifier and cannot guarantee detection of every harmful or disguised capability. Independent analysis and adversarial testing are still required.
- Safety assessments are not yet signed, independently attested, durably persisted, or bound into the enterprise verifier certificate schema.
- Full capability lineage across merged components, integrations, sidecars, replicas, language/runtime transformations, and dependency graphs is not yet implemented.
- The guest-preview Node runner and QuickJS guest-preview route do not yet require a persisted safety attestation for each exact artifact.
- Runtime behavior monitoring, privilege/destination enforcement, revocation, incident response, and artifact quarantine are not yet integrated end-to-end.
- Hardware/firmware/FPGA programming paths do not yet have an implemented safety gate or target-specific authorization workflow.
- The tests have been committed, but no CI run or local test execution is claimed by this document.

Until these remaining controls are implemented and verified, the safety guard must not be represented as comprehensive or production-complete. Existing release and production authorization remain separate and blocked where their evidence is absent.
