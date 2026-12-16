# Daisy 120-Tether Learning Bubble Contract

## Purpose

The Learning Bubble binding is a source-backed relationship layer between the existing 54-node NodeRegistry, the 120-entry synapse manifest, and the canonical formal contract catalogs (88 DFRL + 32 DH).

It does not create tether relationships, execute nodes, authorize providers, promote discovery evidence, or activate training. Missing or inconsistent source data remains BLOCKED.

## Runtime inputs

The DaisyEcosystem scenario reads these environment variables:

- DAISY_LEARNING_BUBBLE_MANIFEST: path to the authoritative 120-tether binding JSON.
- DAISY_SYNAPSE_MANIFEST: path to the authoritative synapse manifest JSON.
- SOLVEX_SOURCE_COMMIT, GITHUB_SHA, or VERCEL_GIT_COMMIT_SHA: the active 40-character source commit. The manifest cannot nominate its own trusted commit.

The loaded synapse manifest must be JSON with:

- expectedSynapses: 120
- synapses: an array of entries each exposing a unique non-empty id or synapseId.

The Learning Bubble manifest is schema version 1.0.0 and contains exactly 120 ordered tethers. Each tether contains:

- tetherIndex: sequential 1 through 120.
- tetherId: TETHER-001 through TETHER-120.
- synapseId: one unique ID from the loaded synapse manifest.
- sourceNodeId and targetNodeId: registered IDs from the live 54-node registry; self-links are rejected.
- contractDomain and contractId: positions 1–88 map in order to DFRL-P-001 through DFRL-P-088; positions 89–120 map in order to DH-P-001 through DH-P-032.
- evidencePolicy: WITHHELD_ONLY.
- executionAuthorized: false.
- weightBindingState: UNBOUND, REFERENCE_TRAINER_ONLY, or HELD_OUT_EVAL_PENDING.

The synapseManifestSha256 field must equal the SHA-256 digest of the exact UTF-8 bytes loaded from the configured synapse manifest. The sourceCommitSha must equal the active source commit. Do not hash a reserialized JSON object in place of the original bytes.

## Verification boundaries

The validator checks exactly 54 runtime nodes, 120 ordered tether records, the 88 DFRL + 32 DH partition against repository contract catalogs, one-to-one uniqueness and complete coverage of synapse and contract IDs, node membership, source-commit/hash pinning, WITHHELD_ONLY, and non-authorizing behavior. When valid, DaisyEcosystem persists the validated contract IDs, referenced node IDs, and all 120 tether IDs onto the scenario Learning Bubble. The bubble remains UNREVIEWED and INELIGIBLE in the scenario; those references do not authorize training.

The separate verification catalog has 67 definitions: 45 system gates, one closure gate, and 21 pipeline-stage gates. Its 67-entry catalog check proves catalog structure only; it is not evidence that all 67 gates executed or passed. Daisy activation currently has a separate 46-system-gate evidence contract. These counts must not be conflated.

No VERIFIED_ARTIFACT weight state is accepted by this contract. Artifact promotion requires a future, separately defined signed evaluation receipt tied to the active commit and actual held-out results. A catalog count or successful structural manifest check cannot promote a model.

## Current status

The validator and ecosystem integration are implemented. A complete authoritative 120-tether manifest and matching synapse manifest were not present in the inspected Full-Build source snapshot. Until those exact source files are supplied/configured, the runtime step correctly reports BLOCKED. No synthetic tether map is included in this change.