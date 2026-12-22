# SOLVEX isolated software builder — web and API source packages v1

This builder is the first target-specific build adapter. It packages bounded static web application projects and API service source projects into deterministic ZIP source bundles inside a dedicated, networkless container.

## Supported input
- Web product kind: `web_app`, target `browser`, required entrypoint `index.html`.
- API product kind: `api_service`, target `server`, required `package.json` and the safe file named by `main` (defaults to `index.js`).
- Output format: `zip` (`application/zip`), artifact lifecycle format `source_bundle`.
- Up to 1,000 files, 2 MiB per file, 16 MiB aggregate source bytes.
- Only ordinary file paths and base64 file contents are accepted. Absolute paths, traversal, hidden files, dependency/build output directories, duplicate paths, environment files, and common private-key filenames are rejected.

## Isolation
- Digest-pinned Node base image.
- Runtime UID/GID 65534.
- Docker runtime must supply `--network=none`, read-only root filesystem, bounded memory/CPU/PIDs, no capabilities, no-new-privileges, and ephemeral `/tmp`.
- The builder does not install dependencies, run package scripts, execute customer code, or access external services.
- The ZIP is deterministic: sorted paths, fixed timestamps, and exact byte digests.
- The result includes artifact SHA-256 and build-recipe SHA-256. It remains a private, unverified candidate.

## Explicit limitation
This is a reproducible web/API source packager, not a JavaScript compiler, dependency resolver, static-site renderer, server runtime, or deployment system. It does not claim to emit a production-ready compiled application. A later reviewed builder image can add offline/pinned compilation and runtime inspection without weakening this isolation boundary.

## Runtime status
CI builds and exercises this image. Production invocation is not enabled until a dedicated isolated builder host/service, signed tenant/job/source dispatch, private artifact write path, and independent artifact inspection are provisioned. No production database migration is required for this adapter itself.


## Worker invocation adapter

The enterprise worker now recognizes an optional `softwareProject` object in the service-authenticated Kinetic result. The adapter accepts only the current web/browser and API/server project shapes, bounds file count and encoded input size, and invokes the builder only when `SOLVEX_SOFTWARE_BUILDER_IMAGE` is configured as an immutable `@sha256:` image reference. Invocation uses the existing `IsolatedExecutionSandbox` Docker boundary: no network, read-only root, non-root UID, dropped capabilities, no-new-privileges, CPU/memory/PID/time/output limits, and an image that must already be present on the Docker host (`--pull=never`). Remote Docker requires the existing mutual-TLS configuration.

The worker validates the builder's result state, target, ZIP signature, exact byte count, SHA-256, and explicit `executionPerformed=false`, `dependenciesInstalled=false`, and `networkAccess=false` flags. The manifest carries both the signed problem-source digest and a separate digest of the exact sorted generated project files. It binds the candidate to the signed tenant, job, and problem-source digest, then returns the private candidate through the authenticated worker response for the control plane's independent manifest/byte validation and persistence. The customer-facing response strips the private bytes and manifest.

Kinetic does not currently guarantee a `softwareProject` payload. When it omits one, the worker reports `NOT_PROVIDED_BY_KINETIC`; it does not invent an application from the JIT validator or mislabel JIT code as a web/API product. If the pinned builder image or Docker runner is unavailable, the worker reports `BUILDER_NOT_CONFIGURED` or `BUILD_BLOCKED`. This adapter wires the execution path but does not itself implement the upstream software-project generation step or provision a production Docker host.

The enterprise worker image now includes the Docker CLI client, but no local Docker daemon. Set `SOLVEX_SOFTWARE_BUILDER_IMAGE` only after the builder image has been built, tested, published, and pulled onto a separately provisioned isolated Docker host. Configure `DOCKER_HOST` as a TLS endpoint, `DOCKER_TLS_VERIFY=1`, and `DOCKER_CERT_PATH` to the mounted mutual-TLS client certificate directory. Use the immutable digest emitted by the image publication workflow; never use a mutable tag. Do not point the worker at an untrusted or shared Docker daemon.
