# Apply execute-path enterprise policy fallback

From repo root on `fix/guest-runner-config-reuse-v2`:

```bash
git apply services/patches/execute-path-enterprise-policy.patch
npx tsx --test services/guest-test-runner-policy.test.ts
git add services/guest-test-runner.ts
git commit -m "fix(guest-runner): execute path accepts enterprise sandbox policy digest"
git push
```

`verifyDispatch` already dual-env; this aligns `execute()`.
