# SOLVEX Software Production Type Registry

The canonical type registry is `src/enterprise/software-production-registry.ts`.
The typed isolated dispatcher is `src/enterprise/software-production-adapters.ts`.
Together they map artifact kinds to target platforms, formats, builder family, immutable
toolchain image configuration, sandbox resource limits, and verification/delivery requirements.

## Status semantics

- `implemented`: a real builder currently exists and is wired to the bounded isolated
  software-builder path. At this revision, `web_app` and `api_service` are implemented
  for ZIP source packaging only.
- `adapter_ready`: typed request validation, family routing, isolated Docker dispatch,
  worker-output validation, manifest generation, and integrity binding are implemented.
  The family-specific immutable toolchain image is not yet provisioned and tested, so
  production builds are not yet available.
- `contract_only`: only the artifact vocabulary/contract exists; no family adapter is ready.

An adapter-ready status is not a claim that the corresponding native compiler, SDK, signing
system, or package builder is installed. The adapter returns `BUILDER_NOT_CONFIGURED` until
its family-specific image variable contains an immutable `@sha256:` digest.

## Five production adapter families

| Priority | Family | Covered kinds | Formats / targets | Image variable | Status |
|---|---|---|---|---|---|
| 1 | Android | Mobile application | APK/AAB on Android | `SOLVEX_ANDROID_BUILDER_IMAGE` | Adapter ready; image pending |
| 2 | Desktop | Desktop app, CLI, programming tool | EXE/MSI, DMG, DEB/RPM, tar.gz on Windows/macOS/Linux | `SOLVEX_DESKTOP_BUILDER_IMAGE` | Adapter ready; image pending |
| 3 | Libraries | Library/SDK, compiler | wheel, npm tarball, JAR, WASM, native packages | `SOLVEX_LIBRARY_BUILDER_IMAGE` | Adapter ready; image pending |
| 4 | Services | Middleware, cloud service, container image, automation, data pipeline | JAR, ZIP, tar.gz, OCI digest | `SOLVEX_SERVICE_BUILDER_IMAGE` | Adapter ready; image pending |
| 5 | Systems | Firmware, OS, system component, device driver | ISO/IMG, native packages, tar.gz | `SOLVEX_SYSTEMS_BUILDER_IMAGE` | Adapter ready; image pending |

iOS IPA is intentionally not routed through the Android worker. It requires a separate macOS
worker with Xcode, signing identities, and entitlement verification. It remains contract-only
until that platform-specific path is implemented.

## Worker protocol and sandbox boundary

`buildTypedSoftwareArtifact` accepts a tenant/job/source-bound request and bounded source files.
It selects exactly one adapter family, validates kind/target/format, and requires that family's
image variable to be pinned by immutable SHA-256 digest. It then invokes the existing
`IsolatedExecutionSandbox` with:
- network disabled, read-only root filesystem, unprivileged UID, dropped capabilities,
  no-new-privileges, CPU/memory/PID/output/time limits;
- no dependency installation and no customer artifact execution;
- prebuilt toolchains only (dependencies must already be present in the reviewed image).

The worker returns one JSON object with `SOFTWARE_ARTIFACT_BUILT`, exact kind/target/format,
content type, artifact base64 and SHA-256, recipe SHA-256, byte size, immutable toolchain
image digest, and explicit false values for network access, dependency installation, and
customer artifact execution. The adapter rejects mismatches and digest/size failures, then
creates a tenant/job/source-bound manifest. It does not sign, install, execute, deploy, publish,
or authorize payment.

## Required image implementation work

Each image must be built from reviewed, digest-pinned base images and contain its required
toolchain before runtime. No build job may download dependencies or run package-manager install
commands because the sandbox has no network. The five images need:
1. a reviewed entrypoint implementing the worker JSON protocol;
2. per-format build commands and allowlisted project recipes;
3. output signature/structure validation (APK/AAB signing, desktop package checks, library
   metadata, OCI manifest/digest, firmware/driver/OS image validation);
4. SBOM and provenance generation, reproducibility checks, and positive/negative fixtures;
5. VM, emulator, device, or hardware-in-loop validation as applicable.

In particular, iOS IPA needs a distinct macOS/Xcode worker and signing controls. Firmware,
drivers, and OS images must not be flashed, installed, or booted on production hardware as
part of the build step; validation uses disposable VM/device test fixtures.

## Production invariants

1. Registry metadata and adapter routing do not grant execution authority.
2. The existing 21-stage workflow, gates, nodes, verifier boundary, and marketplace admission
   controls remain unchanged.
3. A candidate manifest is not proof of a successful build. Receipts must bind source, recipe,
   output digest, tenant, job, and toolchain image digest.
4. Unsupported family/target/format combinations fail closed. No ZIP fallback may be
   mislabeled as an APK, executable, firmware image, OS image, or container.
5. Build success is not authorization to install, execute, deploy, publish, or charge.
   Each lifecycle transition remains separately authorized and auditable.

## Validation

Run the focused test suite:

```sh
npm run test:software-production-adapters
```

The tests exercise all five routing families using injected sandbox fixtures, confirm missing
images fail closed, and reject forged worker claims and artifact digest mismatches. They do not
prove a real native toolchain image has been built or deployed.


## iOS target status (explicit boundary)

The mobile-app registry lists both `android` and `ios` as vocabulary-level targets and lists `ipa` as a possible format. That shared contract does **not** mean both targets have build adapters. The current typed dispatcher has an Android-only mobile adapter (`target: android`, `format: apk`). An iOS IPA request is rejected with `BUILD_BLOCKED / SOFTWARE_KIND_TARGET_FORMAT_NOT_SUPPORTED` before any sandbox is started.

The iOS path therefore exists at the request/contract level, but native iOS generation and delivery are not yet runnable. To enable it, add a separate macOS worker with Xcode, a reviewed IPA build recipe, controlled Apple signing identity and provisioning-profile custody, entitlement and package inspection, source/recipe/output provenance, and simulator/device install-and-launch validation. Do not route IPA builds through the Android container or treat a PWA as an IPA. Until those pieces and positive/negative fixtures exist, keep iOS fail-closed.
