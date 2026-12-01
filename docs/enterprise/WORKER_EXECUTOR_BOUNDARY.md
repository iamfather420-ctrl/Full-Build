# Enterprise worker executor boundary

## What this change provides

`src/enterprise/worker-executor.ts` provides a deterministic orchestration boundary for the 21 enterprise stages. It accepts only a complete registry of stage implementations with immutable container image digests and implementation identities. It hashes the exact source bytes, passes a fresh copy to each stage, validates each returned receipt, and stops at the first failed, blocked, timed-out, or invalid stage.

The test suite covers incomplete registries, mutable image tags, source-bound receipts, early stop on BLOCKED, and mismatched receipt rejection.

## What this change does not provide

This is not a deployed worker, a sandbox, a queue consumer, a signer, or proof that any of the 21 domain stage engines exists. The test handlers are test fixtures only. The runtime deliberately has no database, object-store, marketplace, deployment, or signing-key integration.

The current legacy `SolutionPipeline` remains prohibited as a worker executor because it has production/global side effects. Do not register it as a stage implementation.

## Required before production use

1. Implement and independently review each of the 21 real stage engines. Each must produce evidence from an actual bounded operation; no synthetic PASS receipts.
2. Package each stage implementation in an immutable digest-pinned image. The worker process must have no production secrets, marketplace credentials, signing private keys, or general network egress.
3. Run the worker in a separately enforced isolation boundary with CPU, memory, disk, process-count, syscall, and wall-clock limits. A cooperative AbortSignal is not a security boundary: the outer supervisor must terminate the process/container when a deadline is exceeded.
4. Connect a tenant-scoped lease/claim queue with atomic claim, lease expiry, retry limits, cancellation, and idempotency. The control plane alone verifies dispatch signatures and persists receipts/artifacts.
5. Keep the verifier as a separately deployed identity and independently recompute source and evidence digests. A worker-produced receipt is not independent verification.
6. Run the CI regression suite and adversarial tenant-isolation, replay, timeout, crash, and artifact-integrity drills before enabling dispatch.

Until these requirements are met, the enterprise job remains NOT_CONNECTED/BLOCKED. A 21-stage result may enter REVIEW_REQUIRED only when all 21 real stage handlers return validated PASSED receipts; this orchestration module alone does not authorize release, publication, or deployment.
