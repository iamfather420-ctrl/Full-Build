
## Milestone 3 infrastructure inspection

The linked Vercel project is `full-build` (`prj_xDcwUu9Ls9OWsJ7EHuYGlKaqE5go`) under the `solvex-b2b-solutions` team. Vercel reports a READY preview deployment for commit `a44f36c279e64554eb0876347433233acb2458c6` at `full-build-enqko4tl1-solvex-b2b-solutions.vercel.app`. This is a web preview deployment only; it is not evidence that the worker or verifier services are deployed.

The authorized Neon project `solvex-disposable-isolation-proof-20261201` (`frosty-hat-83555513`) contains a ready base branch `solvex-isolation-base` and a ready child branch `solvex-isolation-migration` (`br-dawn-leaf-be9hujsi`). The child branch contains the `solvex_enterprise` control-plane tables, including jobs, stage evidence, artifacts, worker dispatch nonces, verifier nonces, and verifier results. Read-only role inspection shows only `neondb_owner`; distinct least-privilege worker and verifier roles are not present in this isolated project, so it cannot yet prove the required service identity separation.

The worker image placeholder was replaced with the registry-resolved digest `oven/bun:1.3.14-slim@sha256:d56a2534ffd262e92c12fd3249d3924d296d97086da773f821d7d0477435ea04`. Docker is unavailable in this sandbox, so the image has not been built and the digest has not been verified against a locally built image. A Docker-capable CI runner must perform that build and provenance check before deployment.

All SOLVEX enterprise database, worker-control, verifier-control, artifact-storage, worker-identity, and verifier-identity environment variables are absent from this sandbox. Accordingly, no live dispatch, durable checkpoint, artifact round-trip, signed verifier receipt, or isolated service deployment was claimed or attempted. Production execution remains BLOCKED.
