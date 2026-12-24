# SOLVEX toolchain image and recipe acceptance gate

## Image publication gate

For each family (android, desktop, libraries, services, systems), record the immutable `ghcr.io/<owner>/solvex-toolchain-<family>@sha256:<digest>` reference from the post-merge workflow. Confirm the image revision label equals the source commit, the image was published from main, and its SBOM and GitHub build-provenance attestation are present and verify against the same digest. Mutable `sha-*` tags are discovery labels only; production configuration must use the digest reference.

## Artifact recipe gate

An image is not an artifact builder until its in-image ENTRYPOINT implements the typed worker JSON contract and has real positive and negative fixtures. The adapter must verify the returned family, kind, target, format, image digest, recipe digest, byte count and SHA-256. The worker must report network access disabled, dependency installation not performed, and customer artifact execution not performed. A worker must reject unsupported combinations rather than returning placeholder bytes.

Each recipe fixture must build a minimal real artifact from source in the corresponding image, inspect the output format and metadata, and compare the result against an independent verifier. Negative fixtures must cover unsafe paths, malformed manifests, unsupported combinations, corrupted output, forged worker flags, timeout/resource exhaustion, and digest mismatch. No production image environment variable is set until its family has at least one supported recipe and the full positive/negative fixture suite passes.

## Initial family boundaries

- Android: APK/AAB only after a real Gradle Android fixture builds offline with a pinned SDK/platform/build-tools set and signing policy. iOS IPA remains a separate macOS/Xcode lane.
- Desktop: enable only tested target/format combinations. Linux cross-compilation does not establish native macOS packaging or platform signing.
- Libraries: enable only individually tested wheel, npm tarball, JAR, or WASM recipes; do not infer support for every format from installed compilers.
- Services: the first enabled recipe is narrowly limited to dependency-free `cloud_service/server/zip` source packages. It validates `package.json` and the declared entrypoint, produces a deterministic ZIP with hashes, and performs no dependency installation or customer-code execution. This is a source package, not a running service or OCI image. JAR, tar-gzip, container-image and other service combinations remain blocked. OCI construction requires a separate rootless OCI builder and provenance lane; do not grant a toolchain container a Docker daemon.
- Systems: enable only tested cross-compiled artifacts. Firmware, OS images and drivers remain blocked from flashing, booting or installation until target-specific VM/device or hardware-in-loop validation exists.

## Lifecycle boundary

A successful build creates candidate artifact bytes and a manifest. It does not execute the customer artifact, independently verify the solution, authorize installation/deployment/publication, admit a marketplace product, or trigger payment. Those remain separate gates and authorities.
