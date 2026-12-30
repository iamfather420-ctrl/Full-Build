#!/usr/bin/env python3
"""Fail-closed training authorization for the first-party Daisy stack.

Real corpus vocabulary training and real corpus optimizer steps stay blocked
until the owner installs an Ed25519 public key and signs an authorization.
The existing trust root is empty, so the gate fails closed.
"""
from __future__ import annotations

import hashlib
import json
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "training/daisy-smollm2/verify-authorization.mjs"
TRUST = ROOT / "training/daisy-smollm2/trust-root"
DOCUMENT_ID = "daisy-first-party-language-model"
TENANT = "iamfather420-ctrl/Full-Build"
DEFAULT_GATE = Path(__file__).resolve().parent / "authorization-gate.json"


class AuthorizationBlocked(RuntimeError):
    pass


def file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def trust_root_empty(trust_dir: Path = TRUST) -> bool:
    if not trust_dir.is_dir():
        return True
    return not any(trust_dir.glob("*.spki.pem"))


def corpus_authorization_block(
    *,
    gate_path: Path = DEFAULT_GATE,
    source_sha256: str,
    trust_dir: Path = TRUST,
) -> str | None:
    if trust_root_empty(trust_dir):
        return "Trusted verification key is unavailable."
    if not SCRIPT.is_file():
        return "Trusted verifier is unavailable."
    if not isinstance(source_sha256, str) or len(source_sha256) != 64:
        return "Independent expected document, digest, or tenant is missing."
    if not gate_path.is_file():
        return "Learning-engine gate is missing."
    process = subprocess.run(
        [
            "node", str(SCRIPT), "gate",
            "--gate", str(gate_path),
            "--trust", str(trust_dir),
            "--document-id", DOCUMENT_ID,
            "--source-sha256", source_sha256,
            "--tenant", TENANT,
        ],
        capture_output=True,
        text=True,
    )
    if process.returncode == 0:
        return None
    return (process.stderr or process.stdout or "Authorization failed.").strip()


def require_corpus_authorization(*, gate_path: Path = DEFAULT_GATE, source_sha256: str, trust_dir: Path = TRUST) -> None:
    reason = corpus_authorization_block(
        gate_path=gate_path,
        source_sha256=source_sha256,
        trust_dir=trust_dir,
    )
    if reason:
        raise AuthorizationBlocked(f"BLOCKED: {reason}")


def load_gate(path: Path = DEFAULT_GATE) -> dict:
    if not path.is_file():
        return {}
    return json.loads(path.read_text(encoding="utf-8"))
