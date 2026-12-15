#!/usr/bin/env python3
"""Acquire the approved Daisy Project Gutenberg grammar batch.

PG-37134 is excluded by corpus policy and is never downloaded.
Each other work is kept only when its own Gutenberg RDF rights element
says it is public domain in the USA and the text file is complete.
A wording difference from an older expected phrase is recorded, not ignored.
A failed work is recorded and the batch continues.
"""
from __future__ import annotations

import hashlib
import json
import re
import sys
import time
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent
RAW = ROOT / "raw" / "gutenberg"
MANIFESTS = ROOT / "manifests"
USER_AGENT = "DaisyOpenLanguageCorpus/1.0 (rights-reviewed public-domain acquisition)"

WORKS = [
    {"id": "PG-14006", "ebook": 14006, "title": "An English Grammar", "authors": ["William Malone Baskervill", "James Witt Sewell"]},
    {"id": "PG-11615", "ebook": 11615, "title": "The Grammar of English Grammars", "authors": ["Goold Brown"]},
    {"id": "PG-14070", "ebook": 14070, "title": "English Grammar in Familiar Lectures", "authors": ["Samuel Kirkham"]},
    {"id": "PG-22577", "ebook": 22577, "title": "Practical Grammar and Composition", "authors": ["Thomas Wood"]},
    {"id": "PG-7188", "ebook": 7188, "title": "Higher Lessons in English", "authors": ["Alonzo Reed", "Brainerd Kellogg"]},
    {"id": "PG-15097", "ebook": 15097, "title": "A Grammar of the English Tongue", "authors": ["Samuel Johnson"]},
    {"id": "PG-30036", "ebook": 30036, "title": "Word Study and English Grammar", "authors": ["Frederick W. Hamilton"]},
]

EXCLUDED = {
    "id": "PG-37134",
    "ebook": 37134,
    "title": "The Elements of Style",
    "authors": ["William Strunk"],
    "acquisitionStatus": "EXCLUDED_BY_CORPUS_POLICY",
    "rightsReviewStatus": "NOT_ACQUIRED",
    "reason": "Explicitly excluded from this corpus. The Elements of Style is not part of the approved seven-book set.",
}


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


def fetch(url: str, timeout: int = 180) -> tuple[bytes, str]:
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    last_error = None
    for attempt in range(4):
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                return response.read(), response.geturl()
        except (urllib.error.URLError, TimeoutError) as exc:
            last_error = str(exc)
            time.sleep(2 ** attempt)
    raise RuntimeError(last_error or "download failed")


def rdf_rights(ebook: int, rdf: bytes) -> str:
    root = ET.fromstring(rdf)
    rights = []
    for element in root.iter():
        if element.tag.endswith("rights") and element.text and element.text.strip():
            rights.append(element.text.strip())
    if not rights:
        raise RuntimeError("RDF rights element missing")
    # Prefer the title-level public-domain statement over boilerplate.
    for value in rights:
        if value.lower() == "public domain in the usa.":
            return value
    raise RuntimeError(f"RDF rights are not a USA public-domain declaration: {rights[:3]}")


def collapsed(text: str) -> str:
    return re.sub(r"\s+", " ", text)


def header_grant(text: str) -> str:
    match = re.search(
        r"This eBook is for the use of anyone anywhere in the United States and most other parts of the world at no cost and with almost no restrictions whatsoever\.",
        collapsed(text),
    )
    if not match:
        raise RuntimeError("per-ebook United States reuse grant not found")
    return match.group(0)


def collection_notice(text: str) -> str:
    match = re.search(
        r"Nearly all the individual works in the collection are in the public domain in the United States\.",
        collapsed(text),
        re.IGNORECASE,
    )
    if not match:
        raise RuntimeError("collection public-domain notice not found after whitespace normalization; not substituting a different phrase")
    return match.group(0)


def acquire(work: dict) -> dict:
    ebook = work["ebook"]
    text_url = f"https://www.gutenberg.org/cache/epub/{ebook}/pg{ebook}.txt"
    rdf_url = f"https://www.gutenberg.org/cache/epub/{ebook}/pg{ebook}.rdf"
    rdf_bytes, rdf_final = fetch(rdf_url, timeout=90)
    rights = rdf_rights(ebook, rdf_bytes)
    payload, final_url = fetch(text_url)
    if len(payload) < 2_000:
        raise RuntimeError(f"payload unexpectedly small ({len(payload)} bytes)")
    text = payload.decode("utf-8-sig", errors="strict")
    if "START OF THE PROJECT GUTENBERG" not in text.upper() or "END OF THE PROJECT GUTENBERG" not in text.upper():
        raise RuntimeError("Gutenberg start or end marker missing")
    if "\ufffd" in text:
        raise RuntimeError("replacement characters present; file is not cleanly decoded")
    grant = header_grant(text)
    notice = collection_notice(text)
    filename = f"{work['id']}.txt"
    path = RAW / filename
    path.write_bytes(payload)
    (RAW / f"{work['id']}.rdf").write_bytes(rdf_bytes)
    release = re.search(r"Release date:\s+[A-Za-z]+\s+\d{1,2},\s+(\d{4})", text)
    published = re.search(r"\b(1[5-9]\d{2}|20[0-2]\d)\b", text[:4000])
    return {
        **work,
        "source": "Project Gutenberg",
        "sourceUrl": f"https://www.gutenberg.org/ebooks/{ebook}",
        "downloadUrl": final_url,
        "rdfUrl": rdf_final,
        "licenseEvidence": rights,
        "headerGrant": grant,
        "collectionNotice": notice,
        "rightsScope": "USA_ONLY",
        "rightsReviewStatus": "ACCEPTED_USA_PUBLIC_DOMAIN",
        "contentQualityStatus": "COMPLETE_READABLE_UTF8",
        "historicalCopyrightNoticePresent": "COPYRIGHT" in text.upper(),
        "sha256": hashlib.sha256(payload).hexdigest(),
        "rdfSha256": hashlib.sha256(rdf_bytes).hexdigest(),
        "bytes": len(payload),
        "filename": filename,
        "releaseYear": int(release.group(1)) if release else None,
        "publicationYearSeenInOpening": int(published.group(1)) if published else None,
        "acquiredAt": now(),
        "acquisitionStatus": "DOWNLOADED_RIGHTS_NOTICE_PRESENT",
    }


def main() -> int:
    RAW.mkdir(parents=True, exist_ok=True)
    MANIFESTS.mkdir(parents=True, exist_ok=True)
    manifest = {
        "corpus": "DAISY_OPEN_LANGUAGE_CORPUS",
        "batch": "PROJECT_GUTENBERG_GRAMMAR_BOOKS_002",
        "createdAt": now(),
        "works": [],
        "excluded": [EXCLUDED],
        "failures": [],
    }
    for work in WORKS:
        print(f"Acquiring {work['id']} — {work['title']}", flush=True)
        try:
            manifest["works"].append(acquire(work))
        except Exception as exc:
            print(f"FAILED {work['id']}: {exc}", file=sys.stderr, flush=True)
            manifest["failures"].append({
                **work,
                "acquisitionStatus": "FAILED",
                "rightsReviewStatus": "NOT_ACCEPTED",
                "reason": str(exc),
                "acquiredAt": now(),
            })
        time.sleep(1)
    manifest["status"] = "ACQUIRED" if manifest["works"] and not manifest["failures"] else "ACQUIRED_WITH_FAILURES"
    path = MANIFESTS / "gutenberg-acquisition.json"
    path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"Accepted {len(manifest['works'])}; failed {len(manifest['failures'])}; manifest {path}")
    return 0 if len(manifest["works"]) == len(WORKS) and not manifest["failures"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
