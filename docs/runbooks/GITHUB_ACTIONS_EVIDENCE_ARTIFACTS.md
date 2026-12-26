# GitHub Actions verification evidence

The authoritative verification and Build/Enterprise CI workflows package evidence into separate, allowlisted bundles rather than uploading the repository's `artifacts/` source tree. The authoritative bundle contains the 120-case DFRL/DH reports, their aggregation and hash manifests, activation and execution gates, and existing machine-readable audit reports. The CI bundle contains the 45-gate sequence, the separate GATE-46 closure, 54-node execution evidence, and execution-gate evidence.

Each bundle includes `manifest.json` with the source commit, workflow run ID and attempt, an explicit verification verdict, gate/activation states, and SHA-256 plus byte size for every included file. The packaging check rejects missing or malformed evidence, mismatched source commits, invalid hashes, and incomplete inventories. `BLOCKED` and `EXTERNAL_PROVIDER_REQUIRED` are reported as such; they are never rewritten as passed.

Evidence artifacts use `actions/upload-artifact@v4`, include workflow-run identity and commit SHA in their names, and are retained for 30 days. Diagnostic output remains in the workflow logs and is not mixed into the machine-readable evidence bundle. The training artifact consumer uses `actions/download-artifact@v4` with the validated source run ID; it does not select an artifact from the current or an unrelated run.

Retention changes apply to new artifacts only. They do not delete existing artifacts or immediately recalculate GitHub Actions storage usage; if uploads remain quota-blocked, review the repository/account artifact inventory and remove only artifacts that are no longer required.
