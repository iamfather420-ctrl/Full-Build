# SOLVEX Mobile isolated Android APK builder

This toolchain builds the pinned native SOLVEX Mobile Terminal source snapshot from `android-source/` for Motorola XT2417-1 (fogo), Android 15 / ARM64.

## Build the image on the isolated Docker host

Build this image on the same Docker daemon that the enterprise worker reaches through mutual TLS. The builder image is loaded locally and is run with `--pull=never`; no registry is needed at runtime.

From the Full-Build repository root on that host:

```sh
docker build --pull -f deploy/android-builder/Dockerfile -t solvex-android-builder:motorola-20261226 .
docker image inspect --format '{{.Id}}' solvex-android-builder:motorola-20261226
```

The second command returns an immutable local image ID in the form `sha256:<64 hex characters>`. Use that exact value as `SOLVEX_ANDROID_BUILDER_IMAGE` on the existing enterprise worker service.

The Dockerfile pins the Android SDK base image by digest and verifies the Gradle 9.3.1 distribution checksum. It prewarms the pinned project by running `:app:assembleDebug` and `:app:testDebugUnitTest`. A failed prewarm means no usable builder image is produced.

## Existing worker connection

The enterprise worker needs a mutual-TLS Docker connection. Configure these values on that worker service; do not commit certificates or private keys:

- `DOCKER_HOST=tcp://<isolated-docker-host>:2376`
- `DOCKER_TLS_VERIFY=1`
- `DOCKER_CERT_PATH=<mounted-client-certificate-directory>`
- `SOLVEX_ANDROID_BUILDER_IMAGE=sha256:<local-image-id>`

The Docker daemon must be the same host on which the image was built. It must support an 8 GiB container, 4 CPUs, a 4 GiB writable workspace, and a 20-minute build. The worker runs the image non-root, with no network, a read-only root filesystem, bounded writable tmpfs, no dependency installation, and no execution of the resulting app.

## Source and output verification

The builder accepts only the pinned source manifest from `iamfather420-ctrl/app-builder-workspace` commit `af0b4df3708747bdd36530210e1f7777ea474de3`. The Kinetic project generator, adapter and sandbox independently bind the source bundle hash and manifest hash before accepting the result.

The builder runs Gradle offline, runs the unit-test task, validates APK ZIP entries, checks package `com.uarefake.solvex`, min SDK 26 and target SDK 35 with `aapt`, and verifies the APK signature with `apksigner`. It returns the APK bytes, SHA-256, toolchain image ID, build recipe digest, package metadata, signature result, test result and source provenance.

The APK remains a private candidate. A passing build does not prove installation or launch on the physical Motorola device and does not authorize publication, marketplace admission or release.

No GitHub Actions workflow is used.
