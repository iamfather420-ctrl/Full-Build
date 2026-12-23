# Daisy topology reconciliation

## Canonical count separation

The active Full-Build topology keeps three different quantities separate:

- **54 functional nodes** — the execution and capability registry.
- **120 paradox cases** — 88 DFRL cases plus 32 DH cases.
- **Tether relationships** — runtime event relationships between paradox execution and node activation/execution. These are not defined as 120 fixed edges.

A paradox count is not a node count, and neither count is a tether-edge count.

## Legacy source material

The archived Solvex-Daisy-Haminja-Kernel-Update snapshot contains an older Daisy dataset with:

- a 59-entry BRAIN_PARADOXES collection;
- 105 solution anchors;
- a separate 54-node registry;
- a SynapticBaseTab presentation that describes 88 paradox operators and 105 solution anchors;
- a tethers.json file containing two tether records.

These are historical data structures from that snapshot. They are not a replacement for the current 88 DFRL + 32 DH corpus, and they do not define a complete 120-edge synaptic graph.

The archived Android TetherManager manages user-created tether bubbles and their persistence. The TetherBubbleNetworkGraph code is a UI visualization. Neither is a source-backed cognitive edge manifest.

## Separate Daisy UI/OS repository

Solvexb2b/Daisy-Himinja-AI-UI-OS contains its own 54-node registry and separate DFRL/DH paradox registries. The repository scan did not find the current Full-Build Tether Session, Learning Bubble capture, or event-derived execution relationship modules there.

Treat that repository as a separate legacy Daisy UI/OS source. Do not silently copy its 59-paradox dataset into the current 120-case corpus or represent its UI graph as live cognitive execution.

## 22-file overlay

The existing docs/daisy/22-file-overlay-reconciliation-2026-11-25.md records the 22-file source overlay and its per-file provenance decisions. That overlay is application/runtime source material; it does not supply model weights, a training corpus, or a canonical 120-edge tether manifest.

## Current implementation direction

The current Full-Build follow-through work uses source-backed runtime events:

1. A paradox execution is recorded with its source and execution evidence.
2. Node activation and node execution remain distinct.
3. Only actually executed node IDs are included in execution evidence.
4. Learning Bubble captures remain UNREVIEWED, license state remains UNKNOWN, and training eligibility remains INELIGIBLE until separate review and authorization.
5. The capture path does not grant node execution authority, automatic training, promotion, release, or marketplace admission.

This event-derived model avoids inventing a static 120-edge graph and preserves the distinction between registered capability, observed activation, execution, evidence, and authorization.

The Daisy AI OS local agent now runs the same Tether router for each accepted prompt and supplies its routing summary to the first-party local model as explicitly UNVERIFIED context. After a successful local answer, the OS can call the Learning Bubble capture adapter. A configured absolute DAISY_LEARNING_BUBBLE_DIR permits a PERSISTED_WITHHELD candidate. Stable problem identity makes identical captures idempotent; new answer/content or evidence revises the same bubble and preserves version history. The stored record retains zero executed nodes, UNREVIEWED verification, UNKNOWN license, and INELIGIBLE training. The OS reports storage durability as NOT_ATTESTED because the process cannot prove that a mounted directory survives redeploys.

## Platform boundary

The current Daisy AI OS package is a Node/Bun application shell with a browser UI, not a native cross-device operating system. The platform-by-platform evidence inventory is maintained in docs/daisy/DAISY_PLATFORM_SUPPORT.md. PlatformTarget declarations do not prove native support.

## Platform boundary

The current Daisy AI OS package is a Node/Bun application shell with a browser UI, not a native cross-device operating system. The platform-by-platform evidence inventory is maintained in docs/daisy/DAISY_PLATFORM_SUPPORT.md. PlatformTarget declarations do not prove native support.

## Maintenance rule

When reconciling future Daisy archives, preserve the original source counts and provenance. Do not rename a 59-paradox legacy dataset as the 120-case corpus, do not count 120 paradox cases as 120 nodes, and do not infer tether edges from UI layout or labels.

## Runtime repair follow-through — 2026-12-16

The Daisy ecosystem reference orchestration now invokes the source-backed runTetherNetwork implementation directly. It checks that the runtime evaluates all 120 paradox records (88 DFRL + 32 DH) against the canonical 54-node registry and reports the observed event-link and activated-node counts. A zero-activation result is reported as a valid no-match outcome; it is not fabricated into a positive reasoning result.

When the local inference runtime is ready and returns a non-empty OK completion, the orchestration passes that goal to DN-43 for deterministic goal decomposition. The handoff requires successful DN-43 execution evidence and fails closed on exceptions or missing evidence. DN-43 planning does not execute customer actions, authorize release, or establish factual proof.

The orchestration supplies the local model with a bounded summary of the activated paradox IDs, activated node IDs, and observed tether events. The prompt explicitly labels this as unverified routing context and forbids treating it as proof or claiming node execution without an execution receipt.

A static DAISY_TETHER_MANIFEST remains an optional additional artifact. It is not required to run the event-derived Tether Bubble and must never be fabricated to satisfy a fixed edge count.
