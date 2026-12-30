#!/usr/bin/env python3
"""Provenance helpers and fail-closed admission for the Daisy language corpus.

Unknown sources, missing owner-approval records, incomplete provenance, and
unresolved third-party rights all fail closed. This module does not train a
model and does not grant blanket rights clearance.
"""
from __future__ import annotations

import hashlib
import html as htmlmod
import json
import re
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent
REGISTRY_PATH = ROOT / "sources.json"
PROVENANCE_PATH = ROOT / "provenance.json"
OWNER_APPROVAL_PATH = ROOT / "owner-approval.json"

REQUIRED_CATALOG_RIGHTS = "Public domain in the USA."
CATALOG_RIGHTS_RE = re.compile(
    r'property=["\']dcterms:rights["\']\s*>\s*([^<]+?)\s*<',
    re.IGNORECASE,
)
PG_START_RE = re.compile(
    r"^\*\*\*\s*START OF (?:THE|THIS) PROJECT GUTENBERG EBOOK.*\*\*\*\s*$",
    re.IGNORECASE | re.MULTILINE,
)
PG_END_RE = re.compile(
    r"^\*\*\*\s*END OF (?:THE|THIS) PROJECT GUTENBERG EBOOK.*\*\*\*\s*$",
    re.IGNORECASE | re.MULTILINE,
)
VOA_DROP_LINE_RE = re.compile(
    r"^(embed|share|copy link|facebook|twitter|telegram|whatsapp|email|"
    r"the code has been copied to your clipboard\.|"
    r"the url has been copied to your clipboard|"
    r"width|height|px|no media source currently available|direct link|"
    r"pop-out player|see comments|"
    r"\d+p \| .*|\d+ kbps \| .*|"
    r"by voa - voice of america english news)$",
    re.IGNORECASE,
)
PROVENANCE_REQUIRED_FIELDS = (
    "sourceId",
    "url",
    "edition",
    "retrievedAt",
    "rightsStatement",
    "rawSha256",
    "cleanedSha256",
    "wordCount",
    "originality",
)
SHA256_RE = re.compile(r"^[0-9a-f]{64}$")
BLOCKING_STATUSES = {
    "EXCLUDED_BY_OWNER",
    "PENDING_REVIEW",
    "APPROVED_PENDING_THIRD_PARTY_RIGHTS_CHECK",
}


class AdmissionBlocked(RuntimeError):
    """Raised when a source cannot enter the approved training set."""


def sha256_bytes(payload: bytes) -> str:
    return hashlib.sha256(payload).hexdigest()


def sha256_text(text: str) -> str:
    return sha256_bytes(text.encode("utf-8"))


def word_count(text: str) -> int:
    return len(re.findall(r"\S+", text))


def load_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def parse_gutenberg_catalog_rights(catalog_html: str) -> str:
    match = CATALOG_RIGHTS_RE.search(catalog_html)
    if not match:
        raise AdmissionBlocked("Project Gutenberg catalog rights field is missing")
    rights = htmlmod.unescape(match.group(1)).strip()
    if not rights:
        raise AdmissionBlocked("Project Gutenberg catalog rights field is empty")
    return rights


def verify_gutenberg_catalog_rights(catalog_html: str) -> str:
    """Fail closed unless the catalog rights field is exactly the USA PD statement."""
    rights = parse_gutenberg_catalog_rights(catalog_html)
    if rights != REQUIRED_CATALOG_RIGHTS:
        raise AdmissionBlocked(
            "Project Gutenberg catalog does not say "
            f"{REQUIRED_CATALOG_RIGHTS!r}; found {rights!r}"
        )
    return rights


def strip_gutenberg_boilerplate(raw_text: str) -> str:
    """Return training text with the PG header, license, and trademark footer removed."""
    start = PG_START_RE.search(raw_text)
    end = PG_END_RE.search(raw_text)
    if not start or not end or end.start() <= start.end():
        raise AdmissionBlocked("Project Gutenberg start/end markers missing or inverted")
    body = raw_text[start.end() : end.start()].strip()
    if not body:
        raise AdmissionBlocked("Project Gutenberg training text is empty after stripping")
    upper = body.upper()
    if "START OF THE PROJECT GUTENBERG" in upper or "END OF THE PROJECT GUTENBERG" in upper:
        raise AdmissionBlocked("Project Gutenberg markers remain in training text")
    if "PROJECT GUTENBERG LICENSE" in upper or "PROJECT GUTENBERG-TM" in upper:
        raise AdmissionBlocked("Project Gutenberg license or trademark text remains in training text")
    return body + "\n"


def extract_voa_article_fragment(page_html: str) -> str:
    match = re.search(r'id=["\']article-content["\'][^>]*>', page_html, re.IGNORECASE)
    if not match:
        raise AdmissionBlocked("VOA article-content container missing")
    rest = page_html[match.end() :]
    end = len(rest)
    for marker in ('id="comments"', 'class="article-categories"', "Follow us"):
        index = rest.find(marker)
        if index != -1:
            end = min(end, index)
    fragment = rest[:end].strip()
    if not fragment:
        raise AdmissionBlocked("VOA article body is empty")
    return fragment


def clean_voa_training_text(page_html: str) -> str:
    fragment = extract_voa_article_fragment(page_html)
    fragment = re.sub(r"<script[\s\S]*?</script>", " ", fragment, flags=re.IGNORECASE)
    fragment = re.sub(r"<style[\s\S]*?</style>", " ", fragment, flags=re.IGNORECASE)
    fragment = re.sub(r"<br\s*/?>", "\n", fragment, flags=re.IGNORECASE)
    fragment = re.sub(r"</(p|div|h[1-6]|li|tr)>", "\n", fragment, flags=re.IGNORECASE)
    fragment = re.sub(r"<[^>]+>", " ", fragment)
    fragment = htmlmod.unescape(fragment)
    lines: list[str] = []
    for line in fragment.splitlines():
        line = re.sub(r"[ \t]+", " ", line).strip()
        if not line or VOA_DROP_LINE_RE.match(line):
            continue
        lines.append(line)
    text = "\n".join(lines).strip()
    if not text:
        raise AdmissionBlocked("VOA cleaned training text is empty")
    return text + "\n"


def index_by_id(rows: list[dict[str, Any]], key: str = "id") -> dict[str, dict[str, Any]]:
    indexed: dict[str, dict[str, Any]] = {}
    for row in rows:
        item_id = row.get(key)
        if not isinstance(item_id, str) or not item_id:
            raise AdmissionBlocked("registry row is missing an id")
        if item_id in indexed:
            raise AdmissionBlocked(f"duplicate id: {item_id}")
        indexed[item_id] = row
    return indexed


def load_registry(path: Path = REGISTRY_PATH) -> dict[str, Any]:
    return load_json(path)


def load_provenance(path: Path = PROVENANCE_PATH) -> dict[str, Any]:
    return load_json(path)


def load_owner_approval(path: Path = OWNER_APPROVAL_PATH) -> dict[str, Any]:
    return load_json(path)


def provenance_complete(record: dict[str, Any] | None) -> str | None:
    if not isinstance(record, dict):
        return "provenance record is missing"
    missing = [field for field in PROVENANCE_REQUIRED_FIELDS if field not in record]
    if missing:
        return f"provenance missing fields: {missing}"
    for field in ("sourceId", "url", "edition", "retrievedAt", "rightsStatement"):
        value = record.get(field)
        if not isinstance(value, str) or not value.strip():
            return f"provenance field {field} is empty"
    for field in ("rawSha256", "cleanedSha256"):
        value = record.get(field)
        if not isinstance(value, str) or not SHA256_RE.match(value):
            return f"provenance field {field} is not a SHA-256 digest"
    word_count_value = record.get("wordCount")
    if not isinstance(word_count_value, int) or word_count_value <= 0:
        return "provenance wordCount must be a positive integer"
    originality = record.get("originality")
    if originality not in {"ORIGINAL", "DERIVED_FROM_ORIGINAL"}:
        return "provenance originality marker is missing or invalid"
    derived = record.get("derivedFromOriginal")
    if derived is not True:
        return "cleaned training text must be marked derived from the original"
    return None


def admit_source(
    source_id: str,
    *,
    registry: dict[str, Any] | None = None,
    provenance: dict[str, Any] | None = None,
    owner_approval: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Return the work record if it may enter the approved training set.

    Unknown IDs fail closed. Owner approval, complete provenance, and a
    non-blocking registry status are all required.
    """
    if not isinstance(source_id, str) or not source_id.strip():
        raise AdmissionBlocked("unknown source: empty source id")
    registry = registry if registry is not None else load_registry()
    provenance = provenance if provenance is not None else load_provenance()
    owner_approval = owner_approval if owner_approval is not None else load_owner_approval()

    works = index_by_id(registry.get("works") or [])
    work = works.get(source_id)
    if work is None:
        raise AdmissionBlocked(f"unknown source: {source_id}")

    status = work.get("status")
    if status in BLOCKING_STATUSES:
        raise AdmissionBlocked(f"{source_id}: status {status} cannot enter the approved training set")
    if status != "OWNER_APPROVED":
        raise AdmissionBlocked(f"{source_id}: status {status!r} is not OWNER_APPROVED")

    approved_ids = owner_approval.get("approvedSourceIds")
    if not isinstance(approved_ids, list) or source_id not in approved_ids:
        raise AdmissionBlocked(f"{source_id}: explicit owner-approval record is missing")
    excluded_ids = owner_approval.get("excludedSourceIds") or []
    if source_id in excluded_ids:
        raise AdmissionBlocked(f"{source_id}: owner exclusion record is present")
    if source_id.startswith("LOC-"):
        loc_approvals = owner_approval.get("locBookApprovals") or []
        matches = [
            row for row in loc_approvals
            if isinstance(row, dict) and row.get("sourceId") == source_id
        ]
        if len(matches) != 1:
            raise AdmissionBlocked(f"{source_id}: explicit LOC owner-approval record is missing")
        approval = matches[0]
        if approval.get("decision") != "Add the six LOC books to the approved list":
            raise AdmissionBlocked(f"{source_id}: LOC owner-approval decision text mismatch")
        if approval.get("approvedOn") != "2026-12-30" or approval.get("authority") != "owner":
            raise AdmissionBlocked(f"{source_id}: LOC owner-approval record is incomplete")
    if source_id.startswith("SOLVEX-DOC-"):
        solvex = owner_approval.get("solvexOwnedVerifiedDocsApproval") or {}
        solvex_ids = solvex.get("approvedSourceIds") or []
        if source_id not in solvex_ids:
            raise AdmissionBlocked(f"{source_id}: SOLVEX owned-docs owner-approval record is missing")
        if not work.get("path") or not work.get("gitSha") or not work.get("sha256"):
            raise AdmissionBlocked(f"{source_id}: path, git SHA, and checksum are required")

    records = provenance.get("records")
    if not isinstance(records, list):
        raise AdmissionBlocked("provenance manifest has no records")
    by_id = index_by_id(records, key="sourceId")
    record = by_id.get(source_id)
    problem = provenance_complete(record)
    if problem:
        raise AdmissionBlocked(f"{source_id}: {problem}")
    if record.get("sourceId") != source_id:
        raise AdmissionBlocked(f"{source_id}: provenance source ID mismatch")
    if source_id.startswith("SOLVEX-DOC-"):
        for field in ("path", "gitSha"):
            if not isinstance(record.get(field), str) or not str(record.get(field)).strip():
                raise AdmissionBlocked(f"{source_id}: provenance {field} is missing")
        if record.get("rawSha256") != work.get("sha256"):
            raise AdmissionBlocked(f"{source_id}: provenance checksum does not match the registry")
    return work


def approved_training_set(
    *,
    registry: dict[str, Any] | None = None,
    provenance: dict[str, Any] | None = None,
    owner_approval: dict[str, Any] | None = None,
) -> list[str]:
    registry = registry if registry is not None else load_registry()
    admitted: list[str] = []
    for work in registry.get("works") or []:
        source_id = work.get("id")
        try:
            admit_source(
                source_id,
                registry=registry,
                provenance=provenance,
                owner_approval=owner_approval,
            )
        except AdmissionBlocked:
            continue
        admitted.append(source_id)
    declared = registry.get("approvedTrainingSet")
    if declared != admitted:
        raise AdmissionBlocked(
            "approvedTrainingSet does not match fail-closed admission results: "
            f"declared={declared!r} admitted={admitted!r}"
        )
    return admitted
