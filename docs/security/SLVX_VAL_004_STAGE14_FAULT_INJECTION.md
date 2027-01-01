# SLVX-VAL-004 Stage 14 test-only fault seam

This change adds a narrowly scoped fault-injection seam at the Stage 14 boundary. It exists only to test classification and fail-closed control behavior; it is not an oracle, verifier, recovery engine, or proof of production fault handling.

## Guard

The pipeline accepts `testOnlyStage14Fault` only when both conditions are true:

- `NODE_ENV=test`
- `SOLVEX_ENABLE_STAGE14_TEST_FAULTS=true`

A supplied test fault outside that explicit test process returns a FAILED stage outcome. The seam cannot create a PASSED outcome.

## Fault contracts

| Class | Injected outcome | Required behavior |
| --- | --- | --- |
| A — recoverable operational fault | BLOCKED | Preserve evidence; a separate candidate resynthesis may be proposed; no retry is executed by this seam; governing gates remain unchanged. |
| B — invariant/policy fault | FAILED | Hard lock; force halt even if generic continuation options are set; no autonomous workaround. |
| U — indeterminate evidence | BLOCKED | Freeze branch; require review; force halt even if generic continuation options are set. |

Fault class/code pairs are allowlisted. A mismatched pair is rejected.

## Explicit limitations

- This seam injects synthetic test outcomes; it does not reproduce a real connector outage, policy breach, contradictory telemetry source, or missing production witness.
- Class A does not autonomously retry or prove successful recovery.
- No external oracle is called by the seam.
- No 21-stage production run, JIT artifact, marketplace release, migration, or deployment is performed by these tests.
- Passing these unit tests proves only that the Stage 14 test-outcome model and hard-stop wiring behave as specified.
