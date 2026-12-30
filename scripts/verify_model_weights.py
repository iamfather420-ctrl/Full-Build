#!/usr/bin/env python3
"""Fail-closed SHA-256 verification for interim Supertonic and SmolLM2 weights."""
from __future__ import annotations

import hashlib
import json
import os
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
MANIFEST_PATH = Path(os.environ.get("SOLVEX_MODEL_WEIGHT_MANIFEST", REPO_ROOT / "config/model-weight-manifest.json"))


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def load_manifest() -> dict:
    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf8"))
    if manifest.get("schema") != "solvex-interim-model-weight-manifest/v1":
        raise RuntimeError("BLOCKED: model weight manifest schema mismatch")
    return manifest


def verify_files(root: Path, expected: dict[str, str]) -> None:
    if not root.is_dir():
        raise RuntimeError(f"BLOCKED: model directory missing: {root}")
    for relative, expected_sha in expected.items():
        path = root / relative
        if not path.is_file():
            raise RuntimeError(f"BLOCKED: required model file missing: {relative}")
        actual = sha256_file(path)
        if actual != expected_sha.lower():
            raise RuntimeError(f"BLOCKED: SHA-256 mismatch for {relative}")


def supertonic_cache_dir(manifest: dict | None = None) -> Path:
    override = os.environ.get("SUPERTONIC_CACHE_DIR", "").strip()
    if override:
        return Path(override).expanduser()
    cache_name = (manifest or load_manifest())["supertonic"]["cacheDirName"]
    return Path.home() / ".cache" / cache_name


def verify_supertonic_weights(model_dir: Path | None = None) -> None:
    manifest = load_manifest()
    verify_files(model_dir or supertonic_cache_dir(manifest), manifest["supertonic"]["files"])


def verify_smollm2_snapshot(snapshot_dir: Path) -> None:
    manifest = load_manifest()
    verify_files(snapshot_dir, manifest["smollm2"]["files"])


def verify_smollm2_gguf(model_path: Path) -> None:
    manifest = load_manifest()
    expected_sha = manifest["smollm2"]["ggufSha256"]
    expected_bytes = int(manifest["smollm2"]["ggufBytes"])
    if not model_path.is_file() or model_path.stat().st_size != expected_bytes:
        raise RuntimeError("BLOCKED: SmolLM2 GGUF is missing or has the wrong size")
    if sha256_file(model_path) != expected_sha:
        raise RuntimeError("BLOCKED: SmolLM2 GGUF SHA-256 mismatch")


def main(argv: list[str]) -> int:
    if len(argv) < 2:
        print("usage: verify_model_weights.py supertonic|smollm2-snapshot|smollm2-gguf [path]", file=sys.stderr)
        return 2
    command = argv[1]
    try:
        if command == "supertonic":
            verify_supertonic_weights(Path(argv[2]) if len(argv) > 2 else None)
        elif command == "smollm2-snapshot":
            if len(argv) < 3:
                raise RuntimeError("BLOCKED: snapshot path required")
            verify_smollm2_snapshot(Path(argv[2]))
        elif command == "smollm2-gguf":
            if len(argv) < 3:
                raise RuntimeError("BLOCKED: GGUF path required")
            verify_smollm2_gguf(Path(argv[2]))
        else:
            raise RuntimeError(f"BLOCKED: unknown verification command {command}")
    except Exception as exc:
        print(str(exc), file=sys.stderr)
        return 2
    print(json.dumps({"status": "MODEL_WEIGHTS_VERIFIED", "command": command}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
