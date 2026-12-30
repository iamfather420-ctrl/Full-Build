#!/usr/bin/env python3
"""Deterministic loader for owner-admitted Daisy corpus sources.

The loader runs the corpus validator, then admits only sources that pass the
provenance admission gate. Original and derived artifacts stay separate.
Unadmitted sources fail closed. Loading corpus bytes for training is blocked
until the owner authorization gate passes.
"""
from __future__ import annotations

import hashlib
import subprocess
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
CORPUS = ROOT / "training/daisy-corpus"
if str(CORPUS) not in sys.path:
    sys.path.insert(0, str(CORPUS))

from provenance import (  # noqa: E402
    AdmissionBlocked,
    admit_source,
    approved_training_set,
    load_owner_approval,
    load_provenance,
    load_registry,
)

from gate import AuthorizationBlocked, require_corpus_authorization

VALIDATE = CORPUS / "validate_sources.py"


class CorpusLoadBlocked(RuntimeError):
    pass


def _sha256_bytes(payload: bytes) -> str:
    return hashlib.sha256(payload).hexdigest()


def run_validator() -> None:
    process = subprocess.run(
        [sys.executable, str(VALIDATE)],
        capture_output=True,
        text=True,
        cwd=str(ROOT),
    )
    if process.returncode != 0:
        raise CorpusLoadBlocked(
            (process.stderr or process.stdout or "corpus validator failed").strip()
        )


def admitted_source_ids() -> list[str]:
    run_validator()
    return approved_training_set()


def provenance_record(source_id: str) -> dict[str, Any]:
    records = load_provenance().get("records") or []
    for record in records:
        if record.get("sourceId") == source_id:
            return record
    raise AdmissionBlocked(f"{source_id}: provenance record is missing")


def describe_admitted_source(source_id: str) -> dict[str, Any]:
    run_validator()
    work = admit_source(source_id)
    record = provenance_record(source_id)
    return {
        "sourceId": source_id,
        "status": work.get("status"),
        "original": {
            "marker": record.get("rawMarker", "ORIGINAL_RETRIEVAL"),
            "sha256": record.get("rawSha256"),
            "url": record.get("url"),
        },
        "derived": {
            "marker": record.get("cleanedMarker", "DERIVED_FROM_ORIGINAL"),
            "sha256": record.get("cleanedSha256"),
            "derivedFromOriginal": record.get("derivedFromOriginal") is True,
        },
        "edition": record.get("edition"),
        "rightsStatement": record.get("rightsStatement"),
    }


def _local_bytes_for_source(source_id: str, work: dict[str, Any], record: dict[str, Any]) -> tuple[bytes, bytes]:
    """Return (original_bytes, derived_bytes) when the files exist in this repository."""
    if source_id.startswith("SOLVEX-DOC-"):
        path = ROOT / str(work.get("path"))
        payload = path.read_bytes()
        return payload, payload
    if source_id.startswith("LOC-"):
        text_path = ROOT / str(record.get("path"))
        derived = text_path.read_bytes()
        pdf_name = text_path.name.replace(".txt", ".pdf")
        pdf_path = text_path.parent.parent / "raw" / pdf_name
        original = pdf_path.read_bytes() if pdf_path.is_file() else derived
        return original, derived
    raise CorpusLoadBlocked(
        f"{source_id}: original bytes are not stored in Git; acquisition artifacts stay outside the repository"
    )


def load_source_for_training(source_id: str, *, gate_path: Path | None = None) -> dict[str, Any]:
    description = describe_admitted_source(source_id)
    work = admit_source(source_id)
    record = provenance_record(source_id)
    original, derived = _local_bytes_for_source(source_id, work, record)
    if _sha256_bytes(original) != record.get("rawSha256"):
        raise CorpusLoadBlocked(f"{source_id}: original checksum does not match provenance")
    if _sha256_bytes(derived) != record.get("cleanedSha256"):
        raise CorpusLoadBlocked(f"{source_id}: derived checksum does not match provenance")
    digest = record.get("cleanedSha256")
    kwargs = {"source_sha256": digest}
    if gate_path is not None:
        kwargs["gate_path"] = gate_path
    require_corpus_authorization(**kwargs)
    return {
        **description,
        "originalBytes": original,
        "derivedBytes": derived,
    }


def reject_unadmitted(source_id: str) -> None:
    run_validator()
    admit_source(source_id)
