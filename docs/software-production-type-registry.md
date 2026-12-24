# SOLVEX Software Production Type Registry

The canonical registry is implemented in `src/enterprise/software-production-registry.ts`.
It maps each artifact family to target platforms, intended package formats, builder status,
toolchain requirements, isolated build/test environment, verification requirements, and
possible delivery modes.

## Status semantics

- `implemented`: a real builder exists in this repository and is wired to the bounded
  isolated software-builder path. At this revision this applies only to `web_app` and
  `api_service`, which produce ZIP source packages.
- `contract_only`: the artifact family and intended formats are represented in the
  artifact contract/registry, but a production builder is not integrated. This is not
  permission to claim the artifact can be built, installed, executed, deployed, or sold.

The registry's `delivery` field describes the intended delivery mode for that artifact
family, not a live deployment or publication authorization. Download, installation,
execution, deployment, and marketplace publication remain separate lifecycle operations
with their own authorization and proof requirements.

## Current family coverage

| Family | Target / intended formats | Builder status |
|---|---|---|
| Web application | Browser / ZIP, source bundle | Implemented: source packaging only |
| API service | Server / ZIP, source bundle | Implemented: source packaging only |
| Mobile application | Android APK/AAB; iOS IPA | Contract only |
| Desktop application | Windows EXE/MSI; macOS DMG; Linux DEB/RPM | Contract only |
| Library / SDK | Python wheel, npm tarball, JAR, WASM | Contract only |
| CLI tool | Native executable and OS packages | Contract only |
| Automation | ZIP, tar.gz, OCI image | Contract only |
| Data pipeline | ZIP, tar.gz, OCI image | Contract only |
| Firmware | Embedded source/image package | Contract only |
| Operating system | ISO / IMG | Contract only |
| System component | Native executable / OS package | Contract only |
| Device driver | OS/embedded driver package | Contract only |
| Middleware | JAR, ZIP, OCI image | Contract only |
| Compiler / interpreter | Native executable / WASM | Contract only |
| Programming tool | Native installer / WASM | Contract only |
| Cloud service | ZIP, tar.gz, OCI image | Contract only |
| Container image | OCI digest | Contract only |

## Production invariants

1. The registry is descriptive metadata; it does not grant execution authority.
2. The existing 21-stage workflow, gates, nodes, verifier boundary, and marketplace admission
   controls remain unchanged.
3. A candidate manifest is not proof of a successful build. Build receipts must bind source,
   recipe, output digest, tenant, and solution job.
4. Build environments must be isolated and least-privileged. Network access and dependency
   installation are denied by default; any future dependency acquisition must be an explicit,
   separately verified supply-chain stage.
5. Native outputs require format-specific validation. Examples: APK/AAB signing and install
   tests; IPA signing/entitlements; EXE/MSI/DMG/package signing; OCI digest, SBOM and provenance;
   firmware signing and target/hardware validation; OS image boot and rollback tests.
6. A successful build is not an authorization to install, execute, deploy, publish, or charge.
   Each lifecycle transition must be separately authorized and auditable.
7. Unsupported families must fail closed. Do not silently fall back to ZIP packaging and label
   the result as an APK, binary, firmware image, or container.

## Remaining implementation work

- Add isolated, digest-pinned toolchain images per family, beginning with Android APK/AAB,
  then desktop, library/CLI, container/cloud, firmware/driver, and OS image builders.
- Add per-family build contracts and positive/negative fixtures.
- Add artifact-specific verifiers, SBOM/provenance attestations, signature policy, and
  reproducibility checks.
- Add VM/device/emulator test harnesses where appropriate.
- Wire registry selection into the Kinetic artifact request path and reject unsupported
  kind/target/format combinations before dispatch.
- Persist verified manifests/receipts and expose download only after existing lifecycle
  authorization. Never grant production execution identity during intake or validation.

## Validation

Run the focused tests with:

```sh
npx tsx --test src/enterprise/software-production-registry.test.ts src/enterprise/software-artifact-contract.test.ts
```
