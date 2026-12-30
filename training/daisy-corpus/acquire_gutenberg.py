#!/usr/bin/env python3
"""Acquire owner-approved Daisy grammar books from Project Gutenberg.

Rights are verified against the catalog page Copyright field, not against a
phrase inside the downloaded text. The raw file is stored separately from the
cleaned training text. Failures stop the batch.
"""
from __future__ import annotations

import json
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from provenance import (
    AdmissionBlocked,
    load_owner_approval,
    load_registry,
    sha256_bytes,
    strip_gutenberg_boilerplate,
    verify_gutenberg_catalog_rights,
    word_count,
)

USER_AGENT = "DaisyOpenLanguageCorpus/1.0 (rights-reviewed public-domain acquisition)"
APPROVED_GUTENBERG_IDS = (
    "PG-14006",
    "PG-11615",
    "PG-14070",
    "PG-7188",
    "PG-15097",
    "PG-30036",
    "PG-22577",
)


def utc_now() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def fetch(url: str) -> tuple[bytes, str]:
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    last_error = None
    for attempt in range(3):
        try:
            with urllib.request.urlopen(request, timeout=45) as response:
                return response.read(), response.geturl()
        except (urllib.error.URLError, TimeoutError) as exc:
            last_error = str(exc)
            if attempt == 2:
                raise RuntimeError(f"download failed for {url}: {last_error}") from exc
            time.sleep(2 ** attempt)
    raise RuntimeError(f"download failed for {url}: {last_error}")


def gutenberg_works(registry: dict) -> list[dict]:
    works = []
    for work in registry.get("works") or []:
        if work.get("id") in APPROVED_GUTENBERG_IDS:
            works.append(work)
    found = {work["id"] for work in works}
    missing = [item_id for item_id in APPROVED_GUTENBERG_IDS if item_id not in found]
    if missing:
        raise RuntimeError(f"approved Gutenberg works missing from registry: {missing}")
    return works


def acquire_work(work: dict, out_dir: Path, fetch_fn=fetch) -> dict:
    source_id = work["id"]
    if work.get("status") != "OWNER_APPROVED":
        raise RuntimeError(f"{source_id}: not owner-approved for acquisition")
    ebook = int(str(source_id).split("-", 1)[1])
    catalog_url = work.get("url") or f"https://www.gutenberg.org/ebooks/{ebook}"
    text_url = work.get("textUrl") or f"https://www.gutenberg.org/cache/epub/{ebook}/pg{ebook}.txt"

    catalog_retrieved_at = utc_now()
    catalog_bytes, catalog_final_url = fetch_fn(catalog_url)
    catalog_html = catalog_bytes.decode("utf-8", errors="strict")
    rights = verify_gutenberg_catalog_rights(catalog_html)

    raw_retrieved_at = utc_now()
    raw_bytes, text_final_url = fetch_fn(text_url)
    if len(raw_bytes) < 2_000:
        raise RuntimeError(f"{source_id}: payload unexpectedly small ({len(raw_bytes)} bytes)")
    raw_text = raw_bytes.decode("utf-8-sig", errors="strict")
    cleaned = strip_gutenberg_boilerplate(raw_text)
    cleaned_bytes = cleaned.encode("utf-8")

    raw_dir = out_dir / "raw"
    cleaned_dir = out_dir / "cleaned"
    catalog_dir = out_dir / "catalog"
    raw_dir.mkdir(parents=True, exist_ok=True)
    cleaned_dir.mkdir(parents=True, exist_ok=True)
    catalog_dir.mkdir(parents=True, exist_ok=True)

    raw_name = f"{source_id.lower()}-pg{ebook}.txt"
    cleaned_name = f"{source_id.lower()}-pg{ebook}.cleaned.txt"
    catalog_name = f"{source_id.lower()}-catalog.html"
    (raw_dir / raw_name).write_bytes(raw_bytes)
    (cleaned_dir / cleaned_name).write_bytes(cleaned_bytes)
    (catalog_dir / catalog_name).write_bytes(catalog_bytes)

    return {
        "sourceId": source_id,
        "title": work.get("title"),
        "authors": work.get("authors"),
        "url": catalog_url,
        "catalogUrl": catalog_final_url,
        "downloadUrl": text_final_url,
        "edition": work.get("edition"),
        "retrievedAt": raw_retrieved_at,
        "catalogRetrievedAt": catalog_retrieved_at,
        "rightsStatement": rights,
        "catalogSha256": sha256_bytes(catalog_bytes),
        "rawSha256": sha256_bytes(raw_bytes),
        "cleanedSha256": sha256_bytes(cleaned_bytes),
        "rawBytes": len(raw_bytes),
        "cleanedBytes": len(cleaned_bytes),
        "wordCount": word_count(cleaned),
        "rawFilename": f"raw/{raw_name}",
        "cleanedFilename": f"cleaned/{cleaned_name}",
        "catalogFilename": f"catalog/{catalog_name}",
        "originality": "ORIGINAL",
        "derivedFromOriginal": True,
        "cleanedMarker": "DERIVED_FROM_ORIGINAL",
        "acquisitionStatus": "ACQUIRED_CATALOG_RIGHTS_VERIFIED_HEADER_STRIPPED",
    }


def main() -> int:
    out_dir = Path(sys.argv[1] if len(sys.argv) > 1 else "daisy-gutenberg-batch")
    registry = load_registry()
    owner_approval = load_owner_approval()
    out_dir.mkdir(parents=True, exist_ok=True)
    manifest = {
        "corpus": "DAISY_OPEN_LANGUAGE_CORPUS",
        "batch": "PROJECT_GUTENBERG_GRAMMAR_BOOKS_OWNER_APPROVED_2026_12_30",
        "createdAt": utc_now(),
        "works": [],
        "status": "INCOMPLETE",
        "trainingStarted": False,
    }
    for work in gutenberg_works(registry):
        source_id = work["id"]
        if source_id not in owner_approval.get("approvedSourceIds", []):
            raise RuntimeError(f"{source_id}: explicit owner-approval record is missing")
        print(f"Acquiring {source_id} — {work.get('title')}", flush=True)
        manifest["works"].append(acquire_work(work, out_dir))
        time.sleep(1)
    manifest["status"] = "ACQUIRED_PENDING_TRAINING_GATE"
    manifest_path = out_dir / "acquisition-manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"Acquired {len(manifest['works'])} works; manifest: {manifest_path}")
    print("NOTICE: acquisition is not model training and is not a worldwide rights determination.")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (AdmissionBlocked, Exception) as exc:
        print(f"BLOCKED: {exc}", file=sys.stderr)
        raise SystemExit(1)
