#!/usr/bin/env python3
"""Fail-closed checks for the acquired Daisy corpus. This does not start training."""
from __future__ import annotations

import hashlib
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent
REPO = ROOT.parents[1]
sys.path.insert(0, str(REPO / "training" / "daisy-smollm2"))
from train_text import load_records  # noqa: E402
from training_gate import independent_binding  # noqa: E402

REQUIRED = ["PG-14006", "PG-11615", "PG-14070", "PG-22577", "PG-7188", "PG-15097", "PG-30036"]
EXPECTED_VALIDATION = {"PG-14070", "PG-30036", "VOA-LE-3966541"}
EXPECTED_TEST = {"PG-15097", "PG-22577", "VOA-LE-7165568"}
EXPECTED_YEAR = {
    "PG-14006": 1895,
    "PG-11615": 1851,
    "PG-14070": 1829,
    "PG-22577": 2007,
    "PG-7188": 1896,
    "PG-15097": 1812,
    "PG-30036": 1918,
    "VOA-LE-3111026": 2019,
    "VOA-LE-3966541": 2017,
    "VOA-LE-7165568": 2023,
}


def fail(message: str) -> None:
    print(f"BLOCKED: {message}", file=sys.stderr)
    raise SystemExit(1)


def main() -> int:
    gutenberg = json.loads((ROOT / "manifests" / "gutenberg-acquisition.json").read_text(encoding="utf-8"))
    accepted = {work["id"]: work for work in gutenberg["works"]}
    if set(accepted) != set(REQUIRED):
        fail(f"Gutenberg set mismatch: {sorted(accepted)}")
    if any(item["id"] == "PG-37134" for item in gutenberg["works"]):
        fail("PG-37134 was acquired")
    if not any(item["id"] == "PG-37134" and item["acquisitionStatus"] == "EXCLUDED_BY_CORPUS_POLICY" for item in gutenberg["excluded"]):
        fail("PG-37134 exclusion was not recorded")
    if (ROOT / "raw" / "gutenberg" / "PG-37134.txt").exists():
        fail("PG-37134 file exists")
    for work_id, work in accepted.items():
        raw = ROOT / "raw" / "gutenberg" / work["filename"]
        payload = raw.read_bytes()
        if hashlib.sha256(payload).hexdigest() != work["sha256"]:
            fail(f"hash mismatch {work_id}")
        if work["rightsReviewStatus"] != "ACCEPTED_USA_PUBLIC_DOMAIN":
            fail(f"rights not accepted {work_id}")
        if work["licenseEvidence"].lower() != "public domain in the usa.":
            fail(f"unexpected rights evidence {work_id}: {work['licenseEvidence']}")
        text = payload.decode("utf-8-sig")
        if "START OF THE PROJECT GUTENBERG" not in text.upper():
            fail(f"unreadable or incomplete {work_id}")

    voa = json.loads((ROOT / "manifests" / "voa-acquisition.json").read_text(encoding="utf-8"))
    if "public domain" not in voa["rightsPage"]["sentence"].lower():
        fail("VOA rights sentence missing")
    for excluded in voa.get("excluded", []) + voa.get("notDownloaded", []):
        if excluded.get("rightsReviewStatus") == "ACCEPTED_VOA_OWN_PUBLIC_DOMAIN_TEXT":
            fail("excluded document marked accepted")

    corpus = ROOT / "datasets" / "language-model-corpus.jsonl"
    records, digest = load_records(corpus)
    build = json.loads((ROOT / "manifests" / "corpus-build.json").read_text(encoding="utf-8"))
    if digest != build["corpusSha256"]:
        fail("corpus hash does not match build manifest")
    sources = {}
    ids = set()
    for record in records:
        sources.setdefault(record["split"], set()).add(record["sourceId"])
        ids.add(record["sourceId"])
        if record["sourceId"] == "PG-37134":
            fail("excluded work present in dataset")
        if record["trainingEligible"] is not True:
            fail("ineligible record in dataset")
        expected_year = EXPECTED_YEAR.get(record["sourceId"])
        if expected_year is None or record["publicationYear"] != expected_year:
            fail(f"unexpected publication year for {record['sourceId']}: {record['publicationYear']}")
    if sources["train"] & sources["validation"] or sources["train"] & sources["test"] or sources["validation"] & sources["test"]:
        fail("document leakage across splits")
    if not sources["train"] or not sources["validation"] or not sources["test"]:
        fail("a split is empty")
    if sources["validation"] != EXPECTED_VALIDATION or sources["test"] != EXPECTED_TEST:
        fail(f"held-out documents are not in their assigned splits: {sources}")
    binding = independent_binding(corpus)
    if not isinstance(binding, dict):
        fail(f"trainer dataset binding rejected the corpus: {binding}")
    if binding["sourceSha256"] != digest:
        fail("trainer binding hash does not match the corpus bytes")
    if binding["documentId"] != "daisy-open-language-corpus":
        fail("trainer bound this corpus to the wrong document id")
    audit = json.loads((ROOT / "manifests" / "language-model-audit.json").read_text(encoding="utf-8"))
    if audit.get("datasetSha256") != digest:
        fail("language-model audit hash does not match the corpus bytes")
    checkpoints = list(REPO.glob("artifacts/daisy-smollm2*/**/*"))
    receipt = {
        "validatedAt": datetime.now(timezone.utc).isoformat(),
        "status": "PASS",
        "records": len(records),
        "documents": len(ids),
        "corpusSha256": digest,
        "splits": {name: sorted(values) for name, values in sources.items()},
        "checkpointsWritten": 0,
        "checkpointPathsInspected": len(checkpoints),
        "trainingRunStarted": False,
    }
    (ROOT / "manifests" / "validation-receipt.json").write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
    print(f"PASS: {len(records)} trainer records from {len(ids)} documents; corpus {digest}")
    print(f"splits train={len(sources['train'])} validation={len(sources['validation'])} test={len(sources['test'])} documents")
    print(f"checkpoint paths touched by this validator: {len(checkpoints)} inspected, none written")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
