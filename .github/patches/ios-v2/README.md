# Native iOS adapter patches (verified against main 46d3e8a1)

Apply in order after restoring files from main:

```bash
git show origin/main:src/security/IsolatedExecutionSandbox.ts > src/security/IsolatedExecutionSandbox.ts
git show origin/main:src/enterprise/software-artifact-contract.ts > src/enterprise/software-artifact-contract.ts
git show origin/main:src/enterprise/software-production-adapters.ts > src/enterprise/software-production-adapters.ts
git show origin/main:src/enterprise/software-production-adapters.test.ts > src/enterprise/software-production-adapters.test.ts
git show origin/main:docs/software-production-type-registry.md > docs/software-production-type-registry.md
for p in .github/patches/ios-v2/*.patch; do patch -p1 < "$p"; done
npm run test:software-production-adapters
```

Complete source is also prepared in the engineering workspace at `ios-impl/`.

Do not claim IPA production without macOS/Xcode worker.
