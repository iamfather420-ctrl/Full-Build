# SOLVEX toolchain image baseline

This change adds five separately buildable, non-root toolchain images matching the existing typed adapter families:

- Android: OpenJDK, Gradle, Android SDK/platform tools/build tools.
- Desktop: native Linux compiler/build tools, MinGW cross-compiler, DEB/RPM packaging utilities.
- Libraries: Python packaging, Java/Maven, Rust/Cargo, WebAssembly tools.
- Services: Python, Java/Maven, Node/npm runtimes and service build utilities.
- Systems: native compiler/build utilities, ARM and RISC-V cross-compilers, device-tree and boot-image utilities.

All images inherit the repository's digest-pinned Debian Bookworm Node base and run as UID/GID 65532. The image build workflow publishes SHA-tagged GHCR images with SBOM and provenance attestations after merge to main.

## Important capability boundary

These are TOOLCHAIN IMAGES, not yet production artifact builders. They establish preinstalled compiler/SDK environments, but the typed adapter's worker protocol still needs a reviewed, family-specific build-recipe schema and real positive/negative fixtures before any image can be configured as SOLVEX_*_BUILDER_IMAGE. In particular:

- Android SDK availability and APK/AAB packaging/signing must be validated against a real Gradle Android project.
- Desktop cross-compilation is not equivalent to native Windows/macOS signing or DMG/MSI validation. macOS builds require a macOS worker.
- Python/Java/Rust/WASM package outputs need format-specific reproducibility and metadata checks.
- OCI image construction is not enabled here; the service image intentionally does not embed a Docker daemon or grant container-build authority.
- Firmware, OS and driver outputs require target-specific recipes plus disposable VM/device or hardware-in-loop validation. No image is flashed, installed or booted on production hardware.
- iOS IPA remains outside the Android worker and requires a dedicated macOS/Xcode signing pipeline.

Until those contracts and fixture tests pass, the existing adapter must continue returning BUILDER_NOT_CONFIGURED. Building or publishing these images does not authorize customer artifact execution, installation, deployment, publication, marketplace admission, or payment.

## Rebuild

Build locally with docker build -f Dockerfile.toolchain-FAMILY -t solvex-toolchain-FAMILY:local .

The workflow publishes immutable commit tags and records each resolved digest in the workflow summary/artifact. Configure adapter environment variables only after the separate artifact-builder integration gate is satisfied.
