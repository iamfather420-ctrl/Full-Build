# Restore `services/guest-test-runner.ts`

Accidental placeholder overwrote this file on branch `fix/guest-runner-config-reuse`.

## Recovery (run locally with write access)

```bash
git fetch origin
git checkout fix/guest-runner-config-reuse
git checkout e9339c43f19ae939311f70b3fdd94c1746e4a05b -- services/guest-test-runner.ts
```

Then apply the one intentional fix (enterprise policy fallback in `execute`):

```ts
const runnerPolicySha256 = (process.env.SOLVEX_GUEST_SANDBOX_POLICY_SHA256?.trim() || required("SOLVEX_ENTERPRISE_SANDBOX_POLICY_SHA256")).toLowerCase();
```

Commit and push. Good prior tip with full runner + tests: `e9339c43`.
