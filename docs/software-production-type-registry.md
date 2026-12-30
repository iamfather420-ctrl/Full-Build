# SOLVEX Software Production Type Registry

The canonical software-type vocabulary is `src/enterprise/software-production-registry.ts`.
Typed artifact dispatch is implemented in `src/enterprise/software-production-adapters.ts`.
The universal problem-to-solution workflow remains upstream and unchanged: this registry
describes what the production layer can actually build after it receives a verified,
tenant/job-bound solution package. Registry membership is not build capability or authority.

## Capability status semantics

- `implemented`: a complete, format-specific build recipe is wired and tested. This is
  the only status that may describe a finished artifact-producing recipe.
- `source_packaging_only`: bounded source packaging is available. It does not compile,
  package, sign, install, or validate a runnable customer application.
- `product_specific_only`: a builder exists only for a pinned first-party product/source snapshot; it is not a general customer-software builder.
- `adapter_ready`: an exact kind/target/format tuple has a typed isolated adapter route.
  A digest-pinned worker image, real toolchain recipe, and worker validation are still
  required before production builds are available.
- `contract_only`: the type/target/format vocabulary exists, but no matching production
  adapter route is wired. Requests must fail closed.

## Current truthful capability map

| Software type | Current status | What is actually available |
|---|---|---|
| Web application | adapter_ready | Isolated web recipe plus independent serve-and-fetch verification; DEMONSTRATED only with a recorded CI run ID |
| API service | adapter_ready | Isolated API recipe plus independent health-probe verification; DEMONSTRATED only with a recorded CI run ID |
| Mobile application | product_specific_only | Android APK/AAB routes exist (product-specific pinned snapshot for APK). Native iOS IPA has a typed `ios` adapter route (`SOLVEX_IOS_BUILDER_IMAGE`) that fails closed until a digest-pinned macOS/Xcode worker is provisioned. PWA is never labeled as native IPA. |
| Cloud service | adapter_ready | Typed server/ZIP route through the services family; requires a digest-pinned image and a real reviewed worker recipe |
| Desktop app | adapter_ready | Host/CI recipes for DEB/RPM/EXE/MSI/DMG; production Docker images still required for worker dispatch |
| Library / SDK | adapter_ready | npm tarball, JAR, and WASM recipes; DEMONSTRATED only with a recorded CI run ID |
| CLI tool | adapter_ready | Linux CLI recipe; DEMONSTRATED only with a recorded CI run ID |
| Automation / workflow | contract_only | No matching automation adapter route |
| Data pipeline | contract_only | No matching data-pipeline adapter route |
| Firmware | adapter_ready | ARM none-eabi object recipe; hardware flash remains a separate gate |
| Operating system | adapter_ready | First-party ISO and IMG recipes; boot/VM validation remains a separate gate |
| System component | contract_only | No matching system-component adapter route |
| Device driver | contract_only | No matching driver adapter route |
| Middleware | contract_only | No matching middleware adapter route |
| Compiler / language toolchain | contract_only | No matching compiler adapter route |
| Programming / developer tool | contract_only | No matching developer-tool adapter route |
| Container image | adapter_ready | First-party OCI layout recipe; DEMONSTRATED only with a recorded CI run ID |

The dispatcher has six named families (`android`, `ios`, `desktop`, `libraries`, `services`, `systems`).
Android accepts mobile_app/android/apk|aab (APK remains product-specific pinned snapshot).
iOS accepts mobile_app/ios/ipa and requires `SOLVEX_IOS_BUILDER_IMAGE` plus macOS/Xcode mTLS Docker host.
Services accepts cloud-service/server/ZIP. Empty family mappings remain unsupported. Do not enable a kind by merely adding it to a list:
a reviewed format-specific recipe, worker image, output inspection, provenance receipt, and
positive/negative fixtures must exist first.

## What "production-ready" requires

A type moves from `contract_only` or `adapter_ready` to `implemented` only when all of the
following are true for that exact kind/target/format:

1. A digest-pinned builder image is configured and reachable over mutual TLS.
2. A reviewed, format-specific build recipe runs inside the isolated sandbox.
3. Output inspection verifies the artifact structure and integrity.
4. Provenance binds tenant, job, source digest, recipe digest, and toolchain image digest.
5. Positive and negative fixtures pass under `npm run test:software-production-adapters`.
6. Missing configuration fails closed as `BUILDER_NOT_CONFIGURED`.
No generic ZIP, source bundle, or review workspace may be relabeled as a native binary.

The worker protocol binds tenant, job, source digest, build recipe digest, output digest,
and immutable toolchain image digest. Worker output is rejected if it claims network access,
dependency installation, or customer-artifact execution. Build, independent verification,
installation, runtime execution, deployment, publication, and marketplace admission remain
separate lifecycle transitions with separate evidence and authorization.

## Platform-specific requirements

- Android APK/AAB: a general customer-app builder needs a reviewed Android project recipe,
  Gradle/SDK image, signing policy, package inspection, and install/launch tests. The existing
  pinned SOLVEX APK path must not be mistaken for arbitrary customer software.
- iOS IPA: typed adapter route is wired. A real build still requires a separate macOS/Xcode
  worker image, controlled signing/provisioning custody, entitlement and package inspection,
  and simulator install evidence. `physicalDeviceVerified` stays false until independent
  physical-device evidence exists. Never route IPA through Android/Linux. Never label a PWA as IPA.
- Desktop and system software: require target-specific compilers/packagers and disposable
  VM validation; drivers, firmware, and OS images require additional isolated device or
  hardware-in-the-loop validation.
- Containers and services: require OCI/image provenance, SBOM, vulnerability policy,
  tenant-isolation and runtime contract tests. Deployment remains separately authorized.

## Invariants preserved

1. The existing 21-stage pipeline, 46 gates, 54 nodes, paradox workflow, and verifier boundary
   are not replaced or renumbered by this production-layer evolution.
2. Capability, authority, authorization, and execution remain distinct.
3. A completed reasoning pipeline is not proof that a requested software artifact was built.
4. Unsupported types never fall back to a generic candidate or mismatched builder.
5. Build success never authorizes installation, execution, deployment, publication, or payment.

## Validation

Run `npm run test:software-production-adapters`. The tests validate the currently wired
Android snapshot and services routes, missing-image behavior, unsupported-family fail-closed
behavior, worker claims, and artifact integrity. They do not prove external builder images,
Apple signing, native device testing, or production deployment are configured.
