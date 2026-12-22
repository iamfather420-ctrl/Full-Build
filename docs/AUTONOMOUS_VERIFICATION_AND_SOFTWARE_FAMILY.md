# SOLVEX Autonomous Verification and Software Taxonomy

## Purpose

Implement the Autonomous Verification Framework (AVF) in the existing SOLVEX engine so software can be classified, built or integrated, and verified across the major software categories and dimensions. SOLVEX's design target is not limited to today's known categories: it must be extensible enough to specify and create new software categories, execution models, and computational abstractions when a real requirement cannot be met by an existing type.

The software taxonomy is multidimensional. A single product can belong to several categories at once. Core function, end-user application category, deployment platform, licensing/distribution, security intent, and execution substrate must therefore be modeled as separate, composable dimensions rather than one mutually exclusive list.

## Product boundaries

- SOLVEX is the shared problem-solving, paradox-execution, evidence, verification, authorization, and JIT-generation foundation.
- Daisy AI OS remains a separate product built upon SOLVEX. Do not move Daisy UI OS or its runtime into the SOLVEX core.
- uarefake.com remains the public headquarters, product walkthrough, login, and marketplace surface.
- uarefake.space remains the protected customer terminal for intake, execution, verification, testing, evidence, and authorization.
- app-builder-workspace remains the APK workspace.
- These delivery surfaces reuse shared application modules and contracts; they are not separate engines.
- Preserve first-class AI_ON and AI_OFF operation. Both modes use the same SOLVEX verification, security, authorization, and evidence requirements.

## Software classification model

Each software project should receive a versioned classification record with independently selected values from each applicable dimension. Categories are not exclusive across dimensions. Preserve unknown or not-applicable values instead of guessing.

### 1. Core function

- System software: operating systems and system resource/platform management.
- Firmware: low-level software embedded in device memory.
- Device drivers: interfaces between operating systems and hardware peripherals.
- Utility software: diagnostics, configuration, optimization, maintenance, backup, and protective utilities.
- Middleware: integration and communication between applications, services, databases, and operating systems.
- Application software: end-user programs for personal, educational, or business tasks.
- Programming software: development, compilation, debugging, testing, and maintenance tools.

### 2. End-user application category

- Productivity and office software.
- Web browsers.
- Communication and collaboration software.
- Multimedia and creative software.
- Enterprise and business software, including CRM, ERP, HR, accounting, analytics, and business intelligence.
- Database management systems.
- Security software.
- Educational and reference software.
- Simulation and computer-aided design (CAD) software.
- Gaming and entertainment software.
- Artificial intelligence software.

A product may occupy multiple application categories.

### 3. Deployment and platform

- Desktop software.
- Mobile applications.
- Web applications.
- Cloud-delivered software and services, including SaaS, PaaS, and IaaS.
- Embedded software.

Record the actual target operating systems, architectures, hardware constraints, hosting model, runtime dependencies, and supported versions where relevant. A product may support multiple deployment targets.

### 4. Licensing and distribution

- Proprietary / closed-source.
- Open-source, with the exact license identifier and version recorded.
- Freeware.
- Shareware / trialware.
- Freemium.
- Custom / bespoke.
- Off-the-shelf / packaged.
- Public domain, with the basis for that status recorded.

Do not infer license rights from price or source-code visibility. Record license compatibility, attribution, redistribution, modification, commercial-use, and copyleft obligations as applicable. Custom/bespoke and off-the-shelf describe delivery/business models and may coexist with a separate legal license classification.

### 5. Security intent and malicious software

Classify security intent separately from software function. The defensive taxonomy must recognize and analyze:
- Viruses and worms.
- Ransomware.
- Trojans.
- Spyware and adware.
- Other potentially unwanted or malicious software.

AVF may perform defensive identification, static/dynamic analysis in controlled isolation, risk assessment, containment validation, and remediation verification. This category does not authorize SOLVEX to generate, deploy, improve, or operationalize malware or malicious payloads. For a harmful request, fail closed and offer safe defensive analysis or remediation instead.

### 6. Execution substrate and computational model

SOLVEX must be able to build software that runs software—not only applications that run directly as processes on a conventional operating system. Treat the execution substrate as a first-class design dimension. Applicable forms include:

- Interpreters and language runtimes that execute programs or bytecode.
- Virtual machines and managed runtimes that provide an abstract machine and execution environment.
- Emulators that reproduce another system's instruction set or device behavior in software.
- Hypervisors and virtualized computer systems that host guest operating systems and software.
- Containers, application sandboxes, and process-isolation environments.
- Compilers, assemblers, linkers, transpilers, and code-generation systems that transform software into another executable representation.
- Browser engines, scripting engines, workflow engines, and other domain-specific execution environments.
- Distributed runtimes and software-defined compute fabrics that coordinate execution across multiple machines.
- Simulated or synthetic hardware interfaces for development, testing, and compatible workloads.
- New or hybrid execution substrates invented when existing models cannot satisfy the requirements.

The design must distinguish the logical execution target from the physical host. A virtual machine, emulator, interpreter, or software-defined computer can make one software system appear to be the platform on which another system runs; ultimately, its instructions are still carried out by some physical compute substrate. SOLVEX should abstract that host dependency, support portable execution contracts, and avoid claiming that computation occurs without physical resources.

For a request that requires a new kind of computer or runtime, SOLVEX should be able to design the instruction or intermediate representation, execution semantics, memory and resource model, isolation boundaries, I/O model, toolchain, runtime, debugging and observability interfaces, and conformance tests. The new substrate must itself pass AVF before it is trusted to execute other software.

### 7. Software composition, connection, evolution, and replication

SOLVEX must also be able to create software whose primary job is to extend, connect, combine, evolve, or reproduce other software. These are first-class software capabilities and may coexist with any core-function, application, deployment, or licensing category.

- **Sidecar software:** a companion process, service, or module deployed alongside a primary application to provide a supporting capability such as networking, security enforcement, telemetry, caching, proxying, configuration, or protocol handling. Define the sidecar's lifecycle, trust boundary, resource budget, communication contract, and failure behavior separately from the primary application.
- **Software merging and composition:** tools that combine two or more codebases, packages, applications, services, modules, or workflows into one coordinated product. Preserve component provenance, licenses, interfaces, data ownership, configuration, and version history. Detect conflicts and incompatible assumptions; do not silently overwrite or blend behavior.
- **Integration, connector, adapter, bridge, and translation software:** software that enables otherwise separate systems to communicate. This includes API connectors, protocol bridges, format converters, event/message adapters, database connectors, identity federation, and semantic/data mapping. Specify both systems' contracts, authentication and authorization boundaries, data transformations, error handling, retries, idempotency, and observability. Treat translation as meaning-preserving only when tests and explicit mapping rules establish that claim.
- **Evolution and migration software:** software that safely upgrades, refactors, patches, extends, migrates, or adapts an existing program, schema, runtime, or system as requirements and environments change. Maintain versioned change plans, compatibility checks, reversible migrations where feasible, regression tests, provenance, and rollback/recovery paths. Never self-modify or deploy a change outside its authorization policy.
- **Replication, cloning, and scaling software:** software that creates additional instances, replicas, workers, nodes, or compatible copies when more capacity or availability is needed. Distinguish an identical byte-for-byte copy from a configured instance, a fork, a replica, and a newly generated compatible implementation. Preserve identity boundaries, secrets isolation, tenant separation, licensing terms, data consistency, and capacity limits. Replication must not duplicate entitlements or credentials improperly.
- **Software factories and meta-software:** tools that generate, configure, test, package, deploy, or operate other software systems. These may themselves be composed of sidecars, connectors, runtimes, and orchestration components.

For each capability, SOLVEX must identify whether it is composing existing components, modifying an existing artifact, producing a new implementation, or creating additional running instances. AVF must verify the resulting system as a whole and the relevant component boundaries independently.

### 8. Hardware-function replacement and software-defined devices

SOLVEX must be able to investigate, design, build, and verify software that reduces or eliminates dependence on specific hardware components or dedicated devices by reproducing their functions through software, provided the required physical capabilities and resources remain available.

This capability includes:

- **Hardware function virtualization:** expose a software-defined device or interface that presents a compatible contract to applications without requiring the original dedicated component.
- **Peripheral and device emulation:** reproduce documented device behavior, protocols, and interfaces in software for compatible workloads and development environments.
- **Software-defined hardware functions:** move eligible control, signal-processing, networking, storage, security, and other functions from specialized components into general-purpose or programmable compute.
- **Hardware consolidation:** combine multiple functions previously performed by separate components into a shared software-controlled platform when performance, isolation, reliability, and safety requirements permit.
- **Compatibility and legacy enablement:** provide adapters, shims, emulators, or virtual devices that allow supported software to operate on different or newer hardware without the original peripheral.
- **Resource-aware substitution:** assess whether available CPU, memory, storage, bandwidth, power, latency, and real-time behavior can sustain the software replacement.
- **New device architectures:** design software-defined device models and the supporting runtimes, interfaces, drivers, and management tools when existing hardware/software boundaries are unnecessarily restrictive.

Every proposed replacement must identify the exact hardware function being replaced, the software interface that will take its place, the physical resources still required, performance and power trade-offs, timing constraints, failure modes, safety implications, and supported workloads. SOLVEX must not claim that software can replace physical sensing, energy conversion, radio transmission, mechanical movement, or other physical effects without an appropriate physical transducer or resource.

AVF must compare the software-defined implementation against explicit functional and performance acceptance criteria, test compatibility with the intended applications and operating environments, assess security and failure behavior, and record any functions or workloads that remain unsupported. Where a hardware component is safety-critical or regulated, applicable certification and authorization remain separate mandatory gates.

### 9. Hardware evolution and co-evolution

SOLVEX must be able to design, generate, analyze, test, maintain, and evolve the software and programmable logic that configure, control, monitor, and extend hardware. It must also evolve software as the underlying hardware changes. Treat hardware and software as a coordinated, versioned system rather than assuming a fixed hardware platform.

This capability spans the full hardware/software lifecycle:

- **Firmware and embedded evolution:** create, update, patch, migrate, and verify firmware, bootloaders, embedded operating components, device controllers, and board-support packages. Preserve device identity, update provenance, compatibility, recovery, and rollback behavior.
- **Drivers and hardware abstraction:** create and evolve device drivers, hardware abstraction layers, bus/protocol interfaces, compatibility shims, and device discovery/configuration software as hardware revisions and operating environments change.
- **Programmable hardware:** design, synthesize, configure, verify, and evolve FPGA bitstreams, programmable logic, reconfigurable accelerators, and other hardware whose behavior is defined or changed through authorized configuration artifacts. Treat source descriptions, constraints, toolchain versions, generated bitstreams, target-device compatibility, and programming operations as separate verifiable artifacts.
- **Hardware description and design tooling:** generate and maintain hardware-description-language artifacts, logic designs, interface definitions, timing/constraint specifications, simulation models, and hardware/software co-design outputs. Verify generated designs against explicit functional, timing, resource, and interface requirements.
- **Hardware configuration and orchestration:** create software that safely configures, provisions, monitors, calibrates, and coordinates devices and programmable components, with explicit device authorization, state tracking, and recovery plans.
- **Hardware adaptation:** evolve software when processors, architectures, instruction sets, memory layouts, buses, sensors, accelerators, peripherals, firmware interfaces, or device capabilities change. Detect incompatible assumptions and generate migration or compatibility layers where feasible.
- **Software-driven hardware optimization:** identify opportunities to redistribute eligible functions between software, firmware, programmable logic, and dedicated components. Compare correctness, latency, throughput, energy, thermal behavior, reliability, maintainability, and total resource requirements before recommending a change.
- **Hardware/software co-design:** jointly design software and hardware interfaces, execution models, device behavior, and control systems when optimizing either side independently cannot satisfy the requirements.
- **Lifecycle maintenance:** track hardware revisions, end-of-life components, firmware and driver support, security advisories, calibration requirements, and compatibility matrices; generate tested upgrade and replacement paths.
- **New hardware-control models:** invent new software-controlled or reconfigurable device architectures and their supporting compilers, runtimes, firmware, interfaces, simulators, and verification methods when existing approaches are insufficient.

For every change, SOLVEX must distinguish among a software-only adaptation, a firmware update, a programmable-logic reconfiguration, a device configuration change, and a physical hardware modification or replacement. It must never represent a simulated, compiled, or staged artifact as physically installed or activated. Programming or modifying a real device requires explicit authorization, a compatible target, a safe operating state, and a recoverable procedure. Safety-critical, medical, automotive, industrial, aviation, energy, and other regulated systems require their applicable independent certification and operational approvals.

AVF must verify the exact source, toolchain, constraints, firmware image, bitstream, driver, configuration, and target hardware revision as applicable. Verification profiles must include hardware-in-the-loop or equivalent target validation when simulation alone cannot establish behavior; timing and resource closure where relevant; power, thermal, and fault behavior; secure boot and update-chain integrity; rollback/recovery; compatibility across declared revisions; and evidence that the authorized device actually accepted and is running the intended artifact. A successful build or simulated run does not prove a physical device was reconfigured successfully.

Hardware evolution must remain bounded by physical reality. Software can control, configure, emulate, or replace eligible functions, but cannot create absent physical sensors, energy, bandwidth, transducers, actuators, materials, or compute capacity. SOLVEX must expose these dependencies and trade-offs rather than hide them.

## Classification and implementation behavior

1. Classify each project across all applicable dimensions before selecting a build or integration path.
2. Preserve classification provenance: who or what assigned each label, source evidence, confidence, timestamp, taxonomy version, and any unresolved ambiguity.
3. Derive a verification profile from the combination of software function, application category, deployment targets, license obligations, security risks, and execution substrate.
4. Select applicable tests and controls based on the actual artifact and target environment. Do not assume that one generic test suite proves every software class.
5. For unsupported hardware, platforms, or deployment targets, report UNPROVEN for the uncovered scope; do not imply universal compatibility.
6. Verify the exact resulting artifact and each supported target independently. A source repository passing tests does not by itself prove a built binary, firmware image, mobile package, container, runtime, virtual machine, or deployed service.
7. Preserve the distinction between building new software, integrating existing software, packaging, configuring, emulating, virtualizing, and verifying. Record which operation actually occurred.
8. Keep license compliance and release authorization distinct from technical correctness.
9. When an existing execution substrate is insufficient, SOLVEX may design a new one as a software deliverable, then independently verify that substrate before relying on it for downstream builds.

## Execution lifecycle

1. Identify and normalize the problem or software request.
2. Classify the requested software across the taxonomy dimensions, including its execution substrate.
3. Record requirements, constraints, target platforms, dependencies, license requirements, and security boundaries.
4. Build or integrate the candidate and record which paradoxes actually execute when paradox processing is applicable.
5. If required, design and implement the runtime, virtual machine, emulator, or other software execution substrate before building its dependent applications.
6. Separate the problem, solution, variables, requirements, substrate, and candidate artifact into a canonical verification packet.
7. Run independent verification against the exact packet and exact candidate artifact using the applicable verification profile.
8. Issue an autonomous verdict: ACCEPTABLE, NOT_ACCEPTABLE, or UNPROVEN.
9. Generate or package deliverables only when the solution verdict and authorization policy permit it.
10. Test the exact artifact in an isolated environment representative of each declared target.
11. Verify runtime behavior, security, tenant boundaries, provenance, license obligations, and replay consistency.
12. Issue a final artifact certificate and delivery eligibility verdict.
13. Publish or deliver only artifacts that pass every mandatory gate and receive the required customer authorization.

## Autonomous Verification Framework (AVF)

AVF is a first-class engine component between solution generation and authorization/delivery. It must not treat pipeline completion, a sandbox launch, a matching hash, or an AI-generated explanation as proof of correctness.

### Verdicts

- ACCEPTABLE: every mandatory, applicable verification requirement has a valid, independently checkable passing receipt for the declared scope.
- NOT_ACCEPTABLE: at least one mandatory requirement has a reproducible failure or a violated invariant.
- UNPROVEN: evidence is absent, inconclusive, stale, unverifiable, or the required verifier did not execute.

UNPROVEN blocks acceptance and release. It is not silently converted to pass or treated as a human-review queue. The certificate must state its tested scope and must not imply coverage of untested platforms or configurations.

### Verification domains

1. Input provenance and canonicalization.
2. Software taxonomy classification and classification provenance.
3. Paradox catalog selection and actual execution evidence, when applicable.
4. Requirements coverage and problem/solution/variable consistency.
5. Formal logic, invariants, and machine-checkable proof validation where applicable.
6. Exact candidate artifact integrity and reproducible build provenance.
7. Static analysis, type/semantic checks, dependency and supply-chain policy.
8. Isolated functional/runtime tests on exact candidate bytes and declared target environments.
9. Factual claims and external evidence quality, freshness, and traceability.
10. Security, tenant isolation, permissions, policy, and threat-boundary checks.
11. License identification, compatibility, attribution, and distribution obligations.
12. Execution-substrate correctness: instruction/bytecode semantics, isolation, memory safety, resource accounting, determinism where required, host compatibility, and escape-boundary testing.
13. Deterministic replay, regression, and cross-verifier agreement.
14. Certificate integrity, audit trail, and revocation/expiry handling.
15. Safety policy evaluation, harmful-capability prevention, composed-capability analysis, and safety-receipt integrity.

Verification profiles must account for class-specific risks. Examples: firmware and embedded software need target/hardware compatibility and update/recovery checks; drivers need OS/kernel/API compatibility and isolation checks; databases need integrity, migration, access-control, and recovery tests; web/cloud services need API, tenancy, deployment, and operational checks; mobile/desktop packages need platform signing, permissions, and compatibility checks; programming tools need compiler/toolchain correctness and reproducibility checks; virtual machines and runtimes need conformance suites, isolation tests, resource controls, and adversarial guest testing. These are profile requirements, not claims that every check is already implemented.

### Certificate contract

Every completed AVF evaluation must produce a canonical, cryptographically bound certificate containing:
- certificate schema/version and unique ID;
- tenant, problem, job, and execution identifiers;
- taxonomy version and complete multidimensional classification record;
- declared scope: software version, target platforms, architectures, hardware/environment, execution substrate, and configurations tested;
- exact hashes for input packet, solution, source artifact, build outputs, runtime, virtual-machine image, emulator, package, firmware image, container, test bundle, and deployment manifest where applicable;
- verifier identities and immutable verifier build/profile digests;
- per-domain receipt IDs, verdicts, timestamps, evidence references, and failure reasons;
- missing evidence, unsupported targets, and explicitly unverified claims;
- license findings and unresolved obligations;
- final verdict and policy version;
- authorization status kept separate from technical acceptability;
- signature, issuance time, expiry/revocation state, and replay protection.

A certificate must never claim external factual truth merely because internal structure or hashes validate. Hashes establish identity/integrity, not correctness.

## Required invariants

- Capability != Authority != Authorization != Execution.
- Information != Evidence != Proof.
- Prove Before Power.
- A catalog entry is not an executed paradox.
- A passing pipeline is not proof that the resulting software is acceptable.
- A verifier cannot authorize its own release.
- No mandatory check may be waived by AI_ON/AI_OFF mode.
- Classification is not verification; verification is not authorization.
- No human review is required for the ordinary automated verdict path; exceptions requiring customer consent or legally reserved human authorization remain explicit authorization gates, not technical-verification steps.
- Fail closed when mandatory evidence or independent verifier configuration is missing.
- Malware-related functionality remains defensive and must not enable malicious creation or deployment.
- The SOLVEX Safety and Capability Integrity Guard is mandatory before paradox execution, generation, composition, replication, guest execution, release, and hardware operations. BLOCK_HARMFUL and UNPROVEN stop the affected downstream path.
- No component, alternate runtime, integration, sidecar, replica, transformed artifact, AI mode, or customer authorization may bypass or override the safety guard.
- A software-defined execution substrate is still subject to physical resource limits and must not be represented as computation without a physical host.

## Delivery sequence

1. Map the existing Full-Build verification, proof, sandbox, receipt, signing, enterprise job, build, packaging, runtime, and deployment lifecycle. Reuse working components; do not create a parallel verification stack.
2. Implement and integrate the mandatory Safety and Capability Integrity Guard as a control-plane policy boundary before generation and across artifact execution, composition, replication, release, and hardware operations. See [SOLVEX Safety and Capability Integrity Guard](./SOLVEX_SAFETY_AND_CAPABILITY_INTEGRITY_GUARD.md).
2. Implement versioned taxonomy schemas and classification provenance, including execution-substrate metadata.
3. Implement AVF schemas, deterministic verdict aggregation, independent receipt verification, signed certificate issuance, persistence, and replay protection.
4. Integrate AVF into the existing solution pipeline before JIT generation and into the post-build/package/runtime/deployment artifact lifecycle.
5. Add class-specific verification profiles and adversarial tests: missing receipts, false paradox execution claims, stale evidence, mismatched artifact hashes, forged signatures, replay, cross-tenant receipt substitution, verifier outage, contradictory verdicts, incorrect license declarations, unsupported target claims, and runtime isolation failures.
6. Implement build/integration adapters incrementally across the taxonomy, including software execution substrates. Prioritize supported targets and record unsupported coverage explicitly. Do not claim every software type is implemented until each has working adapters, tests, and evidence.
7. Connect Daisy AI OS and the three delivery surfaces through shared versioned contracts without merging their product boundaries.
8. Run unit, integration, security, replay, license-compliance, runtime-conformance, and deployment verification. Promote only after the actual test and runtime receipts pass.

## Known implementation boundary

This document establishes the corrected software taxonomy, extensible execution-substrate requirement, and AVF acceptance contract. It does not assert that taxonomy classification, class-specific build adapters, novel runtimes, AVF integration, production certificates, or deployments are complete. Each capability must be implemented and supported by test/runtime evidence before being marked complete.
