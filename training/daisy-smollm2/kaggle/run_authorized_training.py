#!/usr/bin/env python3
"""Run the existing Daisy trainer on a Kaggle GPU session. Does not reimplement authorization."""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
GATE = ROOT / "training/daisy-smollm2/daisy-open-language-gate.json"
TRUST = ROOT / "training/daisy-smollm2/trust-root"
DATASET = ROOT / "training/daisy-corpus/datasets/language-model-corpus.jsonl"
VERIFIER = ROOT / "training/daisy-smollm2/verify-authorization.mjs"
TRAINER = ROOT / "training/daisy-smollm2/train_text.py"
DOCUMENT_ID = "daisy-open-language-corpus"
TENANT = "iamfather420-ctrl/Full-Build"


def file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def fail(message: str) -> int:
    print(f"BLOCKED: {message}", file=sys.stderr)
    return 2


def verify_before_training() -> int | str:
    if shutil.which("node") is None:
        return fail("node is required so the existing Ed25519 verifier can run")
    if not GATE.is_file() or not DATASET.is_file():
        return fail("signed gate or authorized corpus is missing")
    payload = json.loads(GATE.read_text(encoding="utf-8"))
    authorization = payload.get("authorization") if isinstance(payload, dict) else None
    if not isinstance(authorization, dict):
        return fail("signed gate has no authorization record")
    expected = authorization.get("sourceSha256")
    actual = file_sha256(DATASET)
    if actual != expected:
        return fail("corpus bytes do not match the signed dataset digest")
    if authorization.get("documentId") != DOCUMENT_ID or authorization.get("tenant") != TENANT:
        return fail("signed gate is not the Daisy open-language authorization")
    if authorization.get("keyId") != "daisy-training-root":
        return fail("signed gate key id is not the installed Daisy trust root")
    completed = subprocess.run(
        ["node", str(VERIFIER), "gate", "--gate", str(GATE), "--trust", str(TRUST),
         "--document-id", DOCUMENT_ID, "--source-sha256", actual, "--tenant", TENANT],
        cwd=ROOT, capture_output=True, text=True,
    )
    if completed.returncode != 0:
        return fail((completed.stderr or completed.stdout or "authorization verifier failed").strip())
    return actual


def restore_persisted_checkpoint(output_dir: Path) -> None:
    slug = os.environ.get("DAISY_KAGGLE_DATASET", "").strip()
    if not slug or not os.environ.get("KAGGLE_KEY") or shutil.which("kaggle") is None:
        return
    if output_dir.exists() and any(output_dir.iterdir()):
        return
    import tempfile
    with tempfile.TemporaryDirectory() as temporary:
        restored = subprocess.run(
            ["kaggle", "datasets", "download", "-d", slug, "-p", temporary, "--unzip"],
            capture_output=True, text=True,
        )
        contents = list(Path(temporary).iterdir())
        if restored.returncode != 0 or not contents:
            print("No persisted checkpoint downloaded; starting from the foundation model.")
            return
        output_dir.mkdir(parents=True, exist_ok=True)
        for child in contents:
            shutil.move(str(child), str(output_dir / child.name))


def main() -> int:
    if os.environ.get("DAISY_REQUIRE_PERSIST", "false").lower() == "true":
        if not os.environ.get("KAGGLE_USERNAME") or not os.environ.get("KAGGLE_KEY") or not os.environ.get("DAISY_KAGGLE_DATASET"):
            return fail("persistent Kaggle storage requires KAGGLE_USERNAME, KAGGLE_KEY, and DAISY_KAGGLE_DATASET")
    verified = verify_before_training()
    if isinstance(verified, int):
        return verified
    output_dir = Path(os.environ.get("DAISY_OUTPUT_DIR", "/kaggle/working/daisy-open-language"))
    restore_persisted_checkpoint(output_dir)
    env = os.environ.copy()
    env.update({
        "DAISY_LM_TRAIN_FILE": str(DATASET),
        "DAISY_LEARNING_GATE": str(GATE),
        "DAISY_OUTPUT_DIR": str(output_dir),
        "DAISY_REQUIRE_CUDA": env.get("DAISY_REQUIRE_CUDA", "true"),
        "DAISY_RESUME": env.get("DAISY_RESUME", "true"),
        "DAISY_SAVE_STEPS": env.get("DAISY_SAVE_STEPS", "100"),
        "DAISY_BATCH_SIZE": env.get("DAISY_BATCH_SIZE", "4"),
        "DAISY_EPOCHS": env.get("DAISY_EPOCHS", "3"),
        "DAISY_MAX_LENGTH": env.get("DAISY_MAX_LENGTH", "512"),
    })
    completed = subprocess.run([sys.executable, str(TRAINER)], cwd=ROOT, env=env)
    if completed.returncode != 0:
        return completed.returncode
    manifest = output_dir / "run-manifest.json"
    if not manifest.is_file():
        return fail("trainer exited 0 without a run manifest")
    print(manifest.read_text(encoding="utf-8"))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
