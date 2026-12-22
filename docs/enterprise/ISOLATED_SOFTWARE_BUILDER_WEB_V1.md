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
