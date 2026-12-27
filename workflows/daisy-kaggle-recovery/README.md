# Daisy Kaggle recovery workflow

This Render Workflow provides the first controlled connection to Kaggle.

## First task: read-only inventory

Task: `daisy-kaggle-recovery/inspect_kaggle_recovery_assets`

It authenticates with the Kaggle API token, then lists only account-owned Kaggle
kernels and datasets. It does not download, upload, execute, delete, or update
anything. It does not start model training.

## Secret configuration

The existing secret is currently stored on the Render Kinetic service as
`solvex_daisy_recovery_api_key`. Render does not automatically share a
service's environment variables with a separate Workflow. Add the same secret
value to this Workflow under the exact key:

`solvex_daisy_recovery_api_key`

The workflow maps that value to Kaggle's supported `KAGGLE_API_TOKEN`
environment variable at task runtime. Never put the token in Git, task input,
logs, or source code.

## Recovery sequence

1. Add the secret to this Workflow's Environment page.
2. Run the read-only inventory task.
3. Review the returned notebook/dataset names and metadata, then identify any
   recovery candidates and verify their contents/checksums before downloading.
4. Only after that inventory is reviewed should a separate, explicitly
   authorized restore or training task be added.

No checkpoint is overwritten by this workflow.
