# Daisy archive and legacy-runtime audit

**Audit date:** 2026-12-16  
**Scope:** user-provided Library archives solvex-kernel-ui-final8.zip, solvex-kernel-remediation-build-hardened-final6.zip, Solvex-Daisy-Haminja-Kernel-Update (1).zip, grok-workspace-fixed-final.zip, and daisy_release_verify_tools.zip, compared with the current Full-Build source.

This is a source/archive audit, not a production certification. No archived application, kernel, Android app, external model, or 54-node executor was launched.

## 1. Archive provenance

- solvex-kernel-ui-final8.zip and solvex-kernel-remediation-build-hardened-final6.zip contain the same solvex-final/machine-os/ and solvex-final/daisy-ai-os/ file contents. The compared machine/Daisy subtrees were byte-identical.
- The kernel archive contains 25 machine-os entries (about 79 KB of files), 28 daisy-ai-os entries (about 51 KB), and 65 Android source entries (about 1.09 MB).
- Solvex-Daisy-Haminja-Kernel-Update (1).zip is a Full-Build snapshot with attached assets; it is not the archive that contains the solvex-final/machine-os source.
- grok-workspace-fixed-final.zip is a separate Grok-oriented web workspace, not the current Full-Build runtime.
- daisy_release_verify_tools.zip contains checksum and TAR-inventory scripts for a split 2,415,636,480-byte release archive. The two large release parts were not present in the Library listing, so that release archive was not downloaded or verified. The scripts explicitly verify size, SHA-256, and TAR structure only; they do not establish software safety or production readiness.

## 2. Archived bare-metal i386 kernel

The solvex-final/machine-os/ source is a real, small Multiboot i386 kernel, separate from the Daisy application shell. It includes:

- Multiboot entry and linker layout.
- IDT, PIC remapping, PIT timer interrupts, serial/VGA/PS/2 console.
- A small preemptive kernel-task scheduler.
- A bitmap page-frame allocator and simple heap.
- RTL8139 polling driver with ARP, IPv4, and ICMP echo support.
- Shell commands for status, memory, tasks, nodes, network, ping, Daisy status, reboot, and halt.

### Verification performed in this session

- make test completed successfully in an extracted working copy.
- The host shell test suite passed 14 tests.
- The ELF structural verifier passed 15 image checks.
- make qemu-test could not be reproduced because qemu-system-i386 is not installed in the current environment. The archive README reports an earlier QEMU smoke test, but this audit does not claim a new QEMU pass.

### Explicit limits and defect found

The kernel shell explicitly reports **0/54 native Daisy/SOLVEX nodes**. The kernel does not load the local Daisy model, run the TypeScript node executors, or host the Daisy AI shell.

The source has no paging/virtual memory, user-mode isolation, filesystem/storage driver, TCP/UDP/TLS/HTTP/DHCP stack, USB stack, ARM target, or UEFI boot path. It is an experimental i386 kernel, not a cross-device operating system.

A memory-accounting defect exists in machine-os/src/memory.c: mark() increments usable_frames for available pages, but when a previously available page is later reserved, it decrements free_frames without decrementing usable_frames. memory_total_pages() therefore over-reports usable pages by including reserved pages. The archived source was not modified or copied into the current repository.

## 3. Archived Daisy AI OS shell

The archived daisy-ai-os/ package is an application-level Node/Bun shell, not the bare-metal kernel. Its older DaisyAgent supports an optional OpenAI-compatible remote LLM endpoint through environment configuration.

The current PR implementation deliberately replaces that path with the first-party LocalInferenceRuntime, wires in the event-derived Tether router, and keeps inference unavailable when the approved local model/engine is absent. The archived shell was not used as a separate runtime.

## 4. Legacy Android prototype

The archived Android source is a prototype, not the current 120-case / 54-node Tether runtime.

- TetherBubble.kt is a Room record for text content, source screen, timestamp, and selection state. It is not a paradox/node graph or provenance-aware Learning Bubble.
- TetherManager.kt stores transfer tokens and manages session records for two default external destinations (Google AI Studio and Meta AI). Its response-token method is called directly; the inspected code does not implement a live browser automation bridge to those pages.
- DaisyGeminiService.kt calls the external Gemini API (gemini-3.5-flash) rather than the first-party local model.
- DaisyViewModel clears tether nodes, ingress files, discovery links, consensus tasks, and logs during startup before seeding the two default tethers. This is destructive to previously stored app data.

Do not port this prototype as the current Daisy runtime. A native Android client would need a rewrite around the current local inference contract, current Tether context, non-destructive persistence, and explicit device permission boundaries.

## 5. Legacy user-space PipelineKernel and process workers

The archived solvex-final/src/kernel/PipelineKernel.ts and src/runtime/NodeProcessManager.ts describe 54 child workers on local ports 41001–41054. The inspected node-worker.mjs only exposes /health and /ping; it does not invoke DaisySubsystemExecutors or execute the corresponding node logic.

The process wrapper also has false-positive liveness behavior: after its health-probe retry loop, NodeProcess.start() can set status to online even when no successful probe was observed. The health check validates only HTTP success, not the expected node identity. The manager can consequently report workers as started without proof that the intended node worker is healthy.

This archived process manager is not present in the current Full-Build tree and must not be treated as evidence that 54 functional nodes run as separate OS processes. Do not port it without a source-bound worker identity, successful health attestation, and an actual executor contract.

## 6. Legacy autonomous-update modules

The archived daisyAutonomousEngine.ts and daisySelfUpdater.ts are not present in current Full-Build. Their inspected behavior is not a safe basis for self-healing:

- The autonomous engine can return a fixed result and patch-shaped object without applying or verifying a source change; it also includes a third-party proxy fallback.
- The self-updater changes browser-local flags and reports a generated build version without performing a real build, source update, or independent verification.

These modules were not ported. A success-shaped UI response is not a verified repair receipt.

## 7. Separate Grok workspace

The Grok workspace is a separate application:

- Its Daisy page uses XAI_API_KEY and the grok-4.5 model, not the first-party local model.
- Its kernel runtime explicitly describes an in-process simulation: no OS child processes and no bound node ports.
- Its static 54-node execution artifact sets all_passed: true while retaining provider-required and policy-prohibited outcomes. That aggregate is not proof of 54 functional node successes.

Do not use this workspace as the local Daisy runtime or as current execution evidence.

## 8. Current Full-Build boundary

The current Full-Build implementation remains the source of truth for the current Daisy integration:

- 120 paradox cases = 88 DFRL + 32 DH.
- 54 canonical functional nodes.
- Tether links are derived from actual routing/activation events; the 120 count is not a claim of 120 static synapse edges. The current router performs deterministic lexical matching against paradox/node metadata; it is not a learned neural graph or trained synaptic-weight system.
- Daisy's local agent sends a bounded, explicitly UNVERIFIED Tether routing summary to first-party local inference.
- The Tether router does not execute nodes. Daisy's tool_execution remains NOT_PERFORMED.
- The Learning Bubble capture is idempotent and versioned by stable problem identity: identical captures do not create duplicates; changed answer/content/evidence creates a revision with history.
- Captured bubbles remain UNREVIEWED, license UNKNOWN, and training INELIGIBLE. Versioned capture preserves changed answers/evidence as history, but does not update model weights, paradox weights, or node behavior. No automatic model training or activation occurs.
- DaisySubsystemExecutors is a separate in-process executor surface with database, audit, marketplace, payment-adapter, and external-prover dependencies. It was not called during this audit and is not invoked by the Daisy local agent.

The historical DAISY_COMPLETE_MODEL_BRAIN_WIRING_AUDIT.md records that all_passed in the 54-node coverage contract means all cases produced recognized guarded outcomes; it does not mean 54 functional successes. Its 2026-11-17 run recorded 23 functionally passed, 4 safety passed, 3 provider required, 1 prohibited, and 23 not verified. Treat those counts as a historical snapshot, not a fresh 2026-12-16 execution receipt.

## 9. Integration decisions

- Keep the current Daisy AI OS shell local-first; do not reintroduce Gemini or Grok as fallback providers.
- Keep the archived i386 kernel separate until its memory accounting is corrected and an explicit integration target is chosen.
- Do not port the old Android session-tether prototype or its startup data reset.
- Do not port the health-only PipelineKernel as proof of node execution.
- Do not port the fake-success self-update modules.
- Do not treat Grok's in-process kernel simulation or static execution artifact as native runtime proof.
- Do not run the 54-node executor from this audit: it has side effects and requires its own authorized, isolated execution workflow.

The current PR improves the local Daisy application shell and Learning Bubble capture. It does not claim to finish the archived bare-metal kernel, native Android/iOS/macOS clients, or automatic Learning Bubble training.
