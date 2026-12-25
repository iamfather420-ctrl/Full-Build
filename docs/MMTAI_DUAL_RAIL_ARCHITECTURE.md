# MMTAI: dual-rail autonomous infrastructure

## Definition

**MMTAI means Modular Multi-Track Autonomous Infrastructure.** It is the infrastructure railway operated by Daisy AI-OUS. Its two architectural rails have distinct responsibilities and exchange durable, bounded work products:

1. **Storage rail** — preserves versioned state, learning records, source material, generated artifacts, indexes, and other authorized data. Records are tenant-partitioned, content-addressed or content-hashed where applicable, and recoverable through tested persistence and backup procedures.
2. **Recursive-processing rail** — carries work through repeated reasoning, conflict resolution, solution construction, verification preparation, refinement, and approved runtime tasks. A completed cycle can become a new input foundation, while its durable result is committed back to the storage rail.

The rails are complementary: processing without durable storage loses continuity; storage without recursive processing becomes a passive archive. MMTAI connects them without collapsing their trust boundaries.

## Intelligence and machine relationship

- **Daisy AI-OUS** is the intelligence, operating layer, and infrastructure orchestrator.
- **The Paradox Engine** is inside Daisy's brain and supplies core problem reasoning, paradox expansion, conflict resolution, and solution-engineering capability.
- **MMTAI** is the autonomous storage-and-processing infrastructure Daisy operates around that brain.
- **The verifier and Kinetic authorization boundary** remain responsible for proof, admission, and execution authorization. Daisy's intelligence, a queue claim, a stored record, or a processing result does not independently grant execution authority.
- **Full-Build** is the integrated SOLVEX implementation in which these components operate together.

## Existing implementation mapping

The current Full-Build implementation already supplies important parts of both rails:

| MMTAI responsibility | Existing implementation |
|---|---|
| Durable learning-record storage | NeonDaisyLearningBubbleStore and migration 0027_daisy_neon_learning_bubbles.sql |
| Persistent local memory/index storage | daisy-memory-data volume and services/mmti-memory-worker.ts |
| Durable bounded work scheduling | NeonMmtiTrackQueue and migration 0026_mmti_durable_track_queue.sql |
| Daisy reasoning and recursive memory use | DaisyAgent, DaisyPersistentMemory, and Paradox Engine brain modules |
| Approved customer artifact processing | Kinetic dispatch, customer worker, and format-specific QuickJS worker |
| Operating-layer coordination | UnifiedDaisyAIOS, runtime, permission kernel, and process layer |

The database queue's existing CUSTOMER_EXECUTION and RECURSIVE_MEMORY values are implementation workload lanes, not the definition of MMTAI's two architectural rails. Customer execution remains a separately authorized workload carried by the processing side; it is not a substitute for the storage rail. The Daisy-system memory worker is a processing consumer that reads and validates durable storage, then writes a derived index back to storage.

## Operating contract

1. Processing reads only the tenant or system partition explicitly authorized for that job.
2. Processing consumes immutable references or validated versions; it does not silently overwrite the durable foundation.
3. Results are written as new versions or derived records with integrity metadata.
4. Failed, unverified, conflicted, or unlicensed results remain distinguishable from accepted knowledge and proof.
5. Queue admission and resource scheduling never confer authority to execute generated software.
6. Customer execution remains isolated from Daisy's private memory, inference state, signing material, and other tenants.
7. Daisy does not receive Docker daemon authority. The guest runner receives only the narrowly scoped authority required by its existing sandbox policy.
8. Backup and restore are part of storage readiness; a mounted volume or configured database URL alone is not proof of recoverability.

## Readiness reporting

Daisy's OS status reports the two MMTAI rails separately from legacy implementation workload lanes. Configuration is not live attestation: database variables, a mounted path, or a worker implementation do not prove that migrations, row-level security, worker health, runtime isolation, or backup/restore have passed in production.

The MMTAI readiness state therefore remains CONFIGURED_NOT_LIVE_ATTESTED or PARTIALLY_CONFIGURED until live checks produce evidence. This is observability, not an additional SOLVEX problem-processing stage and not a change to the 21-stage pipeline, 46 gates, 54 nodes, or 120-paradox catalog.