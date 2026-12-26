# SOLVEX isolated Android APK builder

This image builds the repository-owned DAISY Core Android project for the Motorola XT2417-1 (fogo), Android 15 / ARM64 target.

## Build the image on the isolated Docker host

Build this image on the same Docker daemon that the enterprise worker reaches through mutual TLS. The builder image is loaded locally and is run with `--pull=never`; no registry is needed at runtime.

From the Full-Build repository root on that host:

```sh
docker build --pull -f deploy/android-builder/Dockerfile -t solvex-android-builder:motorola-20261226 .
docker image inspect --format '{{.Id}}' solvex-android-builder:motorola-20261226
```

The second command returns an immutable local image ID in the form `sha256:<64 hex characters>`. Use that exact value as `SOLVEX_ANDROID_BUILDER_IMAGE` on the existing enterprise worker service.

The Dockerfile pins the Android SDK base image by digest and verifies the official Gradle 9.3.1 binary distribution checksum. It prewarms the dependency cache by running both `:app:assembleDebug` and `:app:testDebugUnitTest` during image construction. A failed prewarm means no usable builder image is produced.

## Existing worker connection

The existing enterprise worker must have its mutual-TLS Docker connection configured. Set these values on that worker service (do not commit certificates or private keys):

- `DOCKER_HOST=tcp://<isolated-docker-host>:2376`
- `DOCKER_TLS_VERIFY=1`
- `DOCKER_CERT_PATH=<mounted-client-certificate-directory>`
- `SOLVEX_ANDROID_BUILDER_IMAGE=sha256:<local-image-id>`

The Docker daemon must be the same host on which the image was built. It must have capacity for an 8 GiB container, 4 CPUs, a 4 GiB writable workspace, and at least 20 minutes of build time. The worker runs the image non-root, with no network, a read-only root filesystem, bounded writable tmpfs, no dependency installation, and no execution of the resulting customer app.

## Output and verification

The entrypoint accepts only a bounded typed Android project. It builds offline, runs unit tests, validates the APK ZIP entries, checks the package name and SDK levels with `aapt`, and verifies the APK signature with `apksigner`. It returns the APK bytes, SHA-256, immutable toolchain image ID, build recipe digest, package metadata, ABI list, signature verification, and unit-test result.

The worker and artifact contract independently validate the APK structure and receipt before the artifact can be stored as a private candidate. This does not authorize publication or prove installation on the physical Motorola device. Physical installation and launch remain a separate device-level verification step.

No GitHub Actions workflow is used.
