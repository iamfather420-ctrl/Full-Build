# Platform production adapters and independent verification

This document describes Missions 6 and 7 as implemented inside the existing SOLVEX JIT lifecycle. It does not replace the 21-stage pipeline, 46 gates, 54 DN nodes, or 120 paradoxes.

## Lifecycle

1. A verified solution and problem variables must pass `PROBLEM_SOLUTION_VARIABLES`.
2. The platform catalog selects the toolchain and isolated recipe.
3. The recipe builds a real artifact and records SHA-256 plus provenance.
4. Platform tests capture runtime evidence.
5. A distinct independent verifier installs, executes, and checks the artifact.
6. A failing verdict keeps the artifact unpublishable and writes a recursive-improvement finding.

Capability is `DEMONSTRATED` only with a recorded real build checksum and CI run IDs. An adapter interface is `NOT_DEMONSTRATED`.

## Production versus CI demonstration

Render production dispatch still requires digest-pinned builder images and mTLS Docker hosts. Missing configuration fails closed as `BUILDER_NOT_CONFIGURED`.

GitHub-hosted Ubuntu, Windows, and macOS runners demonstrate recipes with pinned host toolchains when `SOLVEX_PLATFORM_PRODUCTION_HOST_TOOLCHAIN=1`. That flag is for isolated demonstration workers, not a production authorization.

Windows and macOS demonstration jobs use higher Actions minute multipliers. They run only on `workflow_dispatch` or when a pull request carries the `platform-builds` label. They do not run on every pull request or push. Ubuntu demonstration builds stay path-filtered to platform-adapter changes.

## Honest gaps

- iOS device-signed IPA requires an Apple developer certificate. Simulator IPA packaging is a separate, lesser claim.
- Firmware hardware flash and OS image boot tests remain separate gates.
- Android emulator launch evidence remains separate from APK/AAB assembly.
