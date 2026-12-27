"""Read-only Kaggle inventory task for Daisy recovery.

This task authenticates to Kaggle and inventories the account's own notebooks
and datasets. It deliberately does not execute kernels, download files, upload
assets, or modify/delete anything. Training is a separate, later authorization.
"""
from __future__ import annotations

import csv
import io
import os
import subprocess
from typing import Any

from render import TaskContext, Workflows

app = Workflows()

# Keep this first run strictly read-only. Kaggle's current CLI accepts the
# account API token through KAGGLE_API_TOKEN.
SECRET_ENV_NAMES = (
    "solvex_daisy_recovery_api_key",
    "SOLVEX_DAISY_RECOVERY_API_KEY",
    "KAGGLE_API_TOKEN",
)
MAX_ROWS = 50
COMMAND_TIMEOUT_SECONDS = 90


def _read_token() -> str | None:
    for name in SECRET_ENV_NAMES:
        value = os.environ.get(name, "").strip()
        if value:
            return value
    return None


def _run_inventory(command: list[str]) -> dict[str, Any]:
    try:
        completed = subprocess.run(
            command,
            check=False,
            capture_output=True,
            text=True,
            timeout=COMMAND_TIMEOUT_SECONDS,
            env=os.environ.copy(),
        )
    except subprocess.TimeoutExpired:
        return {"ok": False, "reason": "KAGGLE_REQUEST_TIMEOUT"}
    except OSError as exc:
        # Return only the exception type; never echo environment or command data.
        return {"ok": False, "reason": f"CLI_LAUNCH_FAILED:{type(exc).__name__}"}

    if completed.returncode != 0:
        # Do not expose stderr: third-party CLI diagnostics are not trusted and
        # must never be allowed to echo credential material into workflow logs.
        return {
            "ok": False,
            "reason": "KAGGLE_API_REQUEST_FAILED",
            "exit_code": completed.returncode,
        }

    try:
        rows = list(csv.DictReader(io.StringIO(completed.stdout)))
    except (csv.Error, UnicodeError):
        return {"ok": False, "reason": "UNREADABLE_CSV_RESPONSE"}

    return {
        "ok": True,
        "count_returned": len(rows),
        "items": rows[:MAX_ROWS],
    }


@app.task
def inspect_kaggle_recovery_assets(_ctx: TaskContext) -> dict[str, Any]:
    """Authenticate and list the user's own Kaggle kernels and datasets."""
    token = _read_token()
    if not token:
        return {
            "status": "BLOCKED",
            "reason": "KAGGLE_TOKEN_NOT_CONFIGURED_ON_WORKFLOW",
            "required_environment_variable": "solvex_daisy_recovery_api_key",
            "next_step": "Add the existing Kaggle API token to this Render Workflow's environment, then rerun this read-only task.",
            "writes_performed": False,
            "training_started": False,
        }

    # Map the existing SOLVEX secret name to Kaggle's supported variable name.
    os.environ["KAGGLE_API_TOKEN"] = token

    kernels = _run_inventory(
        ["kaggle", "kernels", "list", "--mine", "--page-size", str(MAX_ROWS), "--csv"]
    )
    datasets = _run_inventory(
        ["kaggle", "datasets", "list", "--mine", "--page-size", str(MAX_ROWS), "--csv"]
    )

    if not kernels["ok"] or not datasets["ok"]:
        return {
            "status": "AUTHENTICATION_OR_API_FAILED",
            "kernels": kernels,
            "datasets": datasets,
            "writes_performed": False,
            "training_started": False,
            "credential_value_logged": False,
        }

    return {
        "status": "AUTHENTICATED_INVENTORY_COMPLETE",
        "kernels": kernels,
        "datasets": datasets,
        "inventory_scope": "account-owned Kaggle kernels and datasets only",
        "writes_performed": False,
        "downloads_performed": False,
        "kernels_executed": False,
        "training_started": False,
        "credential_value_logged": False,
    }


if __name__ == "__main__":
    app.start()
