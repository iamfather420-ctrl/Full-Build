# SOLVEX git hooks

## Install (once per clone)

```bash
bash scripts/git-hooks/install.sh
```

This copies `pre-commit` into `.git/hooks/pre-commit` and makes it executable.

## What pre-commit blocks

1. Staged files whose entire content is `PLACEHOLDER` (connector truncation artifact).
2. Empty staged source or critical paths under `src/enterprise`, `src/security`, `src/server`, `.github/workflows`.
3. Critical TypeScript under those trees smaller than 50 bytes.
4. Short files that start with `PLACEHOLDER`.
5. Private key PEM blocks and high-confidence live token patterns (`ghp_`, `github_pat_`, `AKIA…`, `sk_live_`).
6. Unsafe paths: `node_modules/`, `.env`, `.env.local`, `.env.production`, `*.pem`, `*.p12`, `*.key`.

## Bypass (emergency only)

```bash
git commit --no-verify
```

Do not use bypass to land PLACEHOLDER or empty critical sources.
