#!/usr/bin/env python3
"""Fail-closed structural and policy checks for the Daisy source registry.

This validator does not grant copyright clearance. A source enters the approved
training set only with an explicit owner-approval record and complete provenance.
Unknown sources fail closed.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from provenance import (
    AdmissionBlocked,
    admit_source,
    approved_training_set,
    load_owner_approval,
    load_provenance,
    provenance_complete,
)

REGISTRY = ROOT / "sources.json"
REQUIRED_SOURCE_FIELDS = {
    "id", "name", "url", "category", "status", "licenseBasis",
    "allowCommercialUse", "attributionRequired", "includeOnly", "exclude", "skills",
}
BLOCKED_LICENSE_MARKERS = ("CC BY-NC", "CC BY-ND", "non-commercial", "no derivatives")
EXCLUDED_SOURCE_IDS = {
    "US_FSI_LANGUAGE_COURSES",
    "AMERICANENGLISH_STATE_GOV",
    "OPENSTAX",
    "LIBRETEXTS",
    "PLEIAS_COMMON_CORPUS",
    "ENGLISH_PUBLIC_DOMAIN_BOOKS",
}
EXCLUDED_WORK_IDS = {"PG-37134"}
BASE_APPROVED_WORK_IDS = {
    "PG-14006",
    "PG-11615",
    "PG-14070",
    "PG-7188",
    "PG-15097",
    "PG-30036",
    "PG-22577",
    "VOA-LE-3111026",
    "VOA-LE-3966541",
    "VOA-LE-7165568",
}
PENDING_VOA = {"VOA-LE-3966541"}
LOC_WORK_IDS = {
    "LOC-24000690",
    "LOC-10033634",
    "LOC-tmp96027691",
    "LOC-11018039",
    "LOC-40017591",
    "LOC-31022301",
}
LOC_QUALITY_FLAGS = {
    "LOC-31022301": "incomplete",
    "LOC-11018039": "PROOF EDITION",
    "LOC-tmp96027691": "London",
}
LOC_RIGHTS = (
    "The books in this collection are in the public domain and are free to use and reuse. "
    "Credit Line: Library of Congress More about Copyright and other Restrictions . "
    "For guidance about compiling full citations consult Citing Primary Sources ."
)
FORBIDDEN_TRAINING_CODE = ("nanochat", "llm.c", "nanogpt")
REPO_ROOT = ROOT.parents[1]


def fail(message: str) -> None:
    print(f"BLOCKED: {message}", file=sys.stderr)
    raise SystemExit(1)


def require_exclusion(record: dict, label: str) -> None:
    exclusion = record.get("exclusion")
    if not isinstance(exclusion, dict):
        fail(f"{label}: EXCLUDED_BY_OWNER requires an exclusion record")
    if not str(exclusion.get("reason") or "").strip():
        fail(f"{label}: exclusion reason is missing")
    if exclusion.get("excludedOn") != "2026-12-30":
        fail(f"{label}: exclusion date must be 2026-12-30")
    if exclusion.get("authority") != "owner":
        fail(f"{label}: exclusion authority must be owner")


def main() -> int:
    try:
        data = json.loads(REGISTRY.read_text(encoding="utf-8"))
        owner_approval = load_owner_approval()
        provenance = load_provenance()
    except (OSError, json.JSONDecodeError) as exc:
        fail(f"cannot read source registry or companion records: {exc}")

    if data.get("schemaVersion") != "1.1.0":
        fail("unsupported schemaVersion")
    if data.get("corpus") != "DAISY_OPEN_LANGUAGE_CORPUS":
        fail("unexpected corpus identifier")
    if data.get("ownerApprovalRecord") != "owner-approval.json":
        fail("owner approval record path is missing")
    if data.get("provenanceManifest") != "provenance.json":
        fail("provenance manifest path is missing")

    policy = data.get("policy", {})
    for key in (
        "requireExplicitLicenseEvidence",
        "requireDocumentLevelProvenance",
        "requireExplicitOwnerApprovalRecord",
        "unknownSourcesFailClosed",
        "excludeUnclearRights",
        "excludeNonCommercial",
        "excludeNoDerivatives",
        "excludeThirdPartyEmbeddedContentUnlessSeparatelyCleared",
        "rawTextIsNotSftConversation",
        "derivedExamplesRequireHumanReview",
        "gutenbergRightsVerifiedFromCatalogPage",
        "keepRawOriginalSeparateFromCleanedTrainingText",
        "firstPartyOnly",
        "noVendoredOpenSourceTrainingCode",
    ):
        if policy.get(key) is not True:
            fail(f"mandatory policy disabled: {key}")

    sources = data.get("sources")
    if not isinstance(sources, list) or not sources:
        fail("sources must be a non-empty array")

    seen = set()
    source_by_id = {}
    for index, source in enumerate(sources):
        missing = REQUIRED_SOURCE_FIELDS - source.keys()
        if missing:
            fail(f"source[{index}] missing fields: {sorted(missing)}")
        if source["id"] in seen:
            fail(f"duplicate source id: {source['id']}")
        seen.add(source["id"])
        source_by_id[source["id"]] = source
        if not source["url"].startswith("https://"):
            fail(f"{source['id']}: source URL must use HTTPS")
        if not source["licenseBasis"].strip():
            fail(f"{source['id']}: missing license basis")
        if not source["includeOnly"].strip() or not source["exclude"].strip():
            fail(f"{source['id']}: include/exclude rules must be explicit")
        if not isinstance(source["skills"], list) or not source["skills"]:
            fail(f"{source['id']}: skills must be a non-empty list")
        if source["allowCommercialUse"] is True and source["status"] not in (
            "PRIORITY_CANDIDATE", "APPROVED_DOCUMENTS_ONLY"
        ):
            fail(f"{source['id']}: inconsistent commercial-use approval status")
        if any(marker.lower() in source["licenseBasis"].lower()
               for marker in BLOCKED_LICENSE_MARKERS):
            fail(f"{source['id']}: incompatible license marker in approval basis")
        if source["id"] in EXCLUDED_SOURCE_IDS:
            if source["status"] != "EXCLUDED_BY_OWNER":
                fail(f"{source['id']}: expected EXCLUDED_BY_OWNER")
            require_exclusion(source, source["id"])
        if source["status"] == "EXCLUDED_BY_OWNER" and source["id"] not in EXCLUDED_SOURCE_IDS:
            fail(f"{source['id']}: unexpected excluded collection")

    missing_excluded = EXCLUDED_SOURCE_IDS - seen
    if missing_excluded:
        fail(f"excluded collections missing from registry: {sorted(missing_excluded)}")
    if source_by_id.get("LOC_ENGLISH_GRAMMAR_SIX_BOOKS", {}).get("status") != "APPROVED_DOCUMENTS_ONLY":
        fail("LOC six-book collection must be APPROVED_DOCUMENTS_ONLY")
    if source_by_id.get("SOLVEX_OWNED_VERIFIED_DOCS", {}).get("status") != "APPROVED_DOCUMENTS_ONLY":
        fail("SOLVEX_OWNED_VERIFIED_DOCS must be APPROVED_DOCUMENTS_ONLY")

    works = data.get("works")
    if not isinstance(works, list) or not works:
        fail("works must be a non-empty array")
    work_by_id = {}
    for work in works:
        work_id = work.get("id")
        if not isinstance(work_id, str) or not work_id:
            fail("work is missing id")
        if work_id in work_by_id:
            fail(f"duplicate work id: {work_id}")
        work_by_id[work_id] = work

    for work_id in EXCLUDED_WORK_IDS:
        work = work_by_id.get(work_id)
        if work is None:
            fail(f"{work_id}: excluded work record was deleted")
        if work.get("status") != "EXCLUDED_BY_OWNER":
            fail(f"{work_id}: expected EXCLUDED_BY_OWNER")
        require_exclusion(work, work_id)

    solvex_ids = {
        work_id for work_id in work_by_id if work_id.startswith("SOLVEX-DOC-")
    }
    if not solvex_ids:
        fail("SOLVEX_OWNED_VERIFIED_DOCS has no recorded documents")
    approved_work_ids = BASE_APPROVED_WORK_IDS | LOC_WORK_IDS | solvex_ids

    for work_id in BASE_APPROVED_WORK_IDS:
        work = work_by_id.get(work_id)
        if work is None:
            fail(f"{work_id}: approved work is missing")
        if work_id in PENDING_VOA:
            if work.get("status") != "APPROVED_PENDING_THIRD_PARTY_RIGHTS_CHECK":
                fail(f"{work_id}: expected APPROVED_PENDING_THIRD_PARTY_RIGHTS_CHECK")
        elif work.get("status") != "OWNER_APPROVED":
            fail(f"{work_id}: expected OWNER_APPROVED")
        if work_id.startswith("PG-") and work.get("catalogRightsStatement") != "Public domain in the USA.":
            fail(f"{work_id}: catalog rights statement must be recorded from the catalog page")
        if work_id.startswith("VOA-LE-") and work.get("requiredAttribution") != "learningenglish.voanews.com":
            fail(f"{work_id}: VOA attribution requirement is missing")

    voa_7165568 = work_by_id["VOA-LE-7165568"]
    excluded_pdfs = voa_7165568.get("excludedLinkedDocuments") or []
    required_pdf_hosts = ("lincs.ed.gov", "readingrockets.org", "aft.org", "eric.ed.gov")
    joined = " ".join(excluded_pdfs)
    for host in required_pdf_hosts:
        if host not in joined:
            fail(f"VOA-LE-7165568: linked third-party PDF from {host} is not excluded")

    loc_approvals = {
        row.get("sourceId"): row
        for row in (owner_approval.get("locBookApprovals") or [])
        if isinstance(row, dict)
    }
    for work_id in LOC_WORK_IDS:
        work = work_by_id.get(work_id)
        if work is None:
            fail(f"{work_id}: LOC book is missing from the registry")
        if work.get("status") != "OWNER_APPROVED":
            fail(f"{work_id}: LOC books must be OWNER_APPROVED")
        if work.get("rightsStatement") != LOC_RIGHTS:
            fail(f"{work_id}: LOC rights statement was not preserved")
        if not work.get("pdfSha256") or not work.get("textSha256"):
            fail(f"{work_id}: LOC checksums are missing")
        if work.get("trainingEligible") is not False:
            fail(f"{work_id}: trainingEligible stays false until the owner signing key is used")
        approval = loc_approvals.get(work_id)
        if not approval or approval.get("decision") != "Add the six LOC books to the approved list":
            fail(f"{work_id}: explicit owner-approval record is missing")
        if work_id in LOC_QUALITY_FLAGS:
            flags = " ".join(work.get("qualityFlags") or [])
            if LOC_QUALITY_FLAGS[work_id] not in flags:
                fail(f"{work_id}: documented quality caveat is missing")
        elif work.get("qualityFlags") not in ([], None):
            pass

    if "2006" not in " ".join(work_by_id["LOC-tmp96027691"].get("qualityFlags") or []):
        fail("LOC-tmp96027691: 2006 preservation notice flag is missing")

    for work_id in sorted(solvex_ids):
        work = work_by_id[work_id]
        if work.get("sourceId") != "SOLVEX_OWNED_VERIFIED_DOCS":
            fail(f"{work_id}: unexpected source class")
        if work.get("status") != "OWNER_APPROVED":
            fail(f"{work_id}: expected OWNER_APPROVED")
        path = work.get("path")
        if not isinstance(path, str) or not path.startswith("docs/"):
            fail(f"{work_id}: path must be a first-party docs/ file")
        lowered = path.lower()
        if any(marker in lowered for marker in ("daisy", "lock", "secret", ".log")):
            fail(f"{work_id}: excluded path class")
        file_path = REPO_ROOT / path
        if not file_path.is_file():
            fail(f"{work_id}: recorded path is missing from the repository")
        digest = __import__("hashlib").sha256(file_path.read_bytes()).hexdigest()
        if digest != work.get("sha256"):
            fail(f"{work_id}: checksum does not match the current file")
        if not isinstance(work.get("gitSha"), str) or len(work.get("gitSha") or "") != 40:
            fail(f"{work_id}: git SHA is missing")

    if owner_approval.get("recordId") != "daisy-owner-training-source-approval-2026-12-30":
        fail("owner approval record id mismatch")
    if set(owner_approval.get("approvedSourceIds") or []) != approved_work_ids:
        fail("owner approval record does not match the approved source list")
    if set(owner_approval.get("excludedSourceIds") or []) != (EXCLUDED_SOURCE_IDS | EXCLUDED_WORK_IDS):
        fail("owner exclusion record does not match the excluded source list")
    if owner_approval.get("pendingReviewSourceIds") not in ([], None):
        fail("pendingReviewSourceIds must be empty after the LOC owner approval")
    if set(loc_approvals) != LOC_WORK_IDS:
        fail("LOC owner-approval records must cover each of the six books")

    records = provenance.get("records")
    if not isinstance(records, list):
        fail("provenance records missing")
    provenance_ids = set()
    for record in records:
        problem = provenance_complete(record)
        if problem:
            fail(f"{record.get('sourceId')}: {problem}")
        provenance_ids.add(record["sourceId"])
    required_provenance = approved_work_ids
    if provenance_ids != required_provenance:
        fail(
            "provenance must cover every owner-approved work and no others: "
            f"missing={sorted(required_provenance - provenance_ids)} "
            f"extra={sorted(provenance_ids - required_provenance)}"
        )

    try:
        admitted = approved_training_set(
            registry=data, provenance=provenance, owner_approval=owner_approval
        )
    except AdmissionBlocked as exc:
        fail(str(exc))
    expected_training = [
        work["id"] for work in works
        if work.get("status") == "OWNER_APPROVED"
    ]
    if admitted != expected_training:
        fail(f"approved training set mismatch: {admitted}")
    if data.get("approvedTrainingSet") != expected_training:
        fail("registry approvedTrainingSet does not match the fail-closed set")

    corpus_text = " ".join(
        path.read_text(encoding="utf-8", errors="ignore").lower()
        for path in ROOT.rglob("*")
        if path.is_file()
        and path.name not in {"test_corpus.py", "validate_sources.py"}
        and path.suffix in {".py", ".json", ".md", ".txt", ".html"}
    )
    for marker in FORBIDDEN_TRAINING_CODE:
        if marker in corpus_text:
            fail(f"first-party corpus must not reference {marker}")

    for blocked_id in sorted(EXCLUDED_WORK_IDS | PENDING_VOA | {"UNKNOWN-SOURCE"}):
        try:
            admit_source(
                blocked_id,
                registry=data,
                provenance=provenance,
                owner_approval=owner_approval,
            )
        except AdmissionBlocked:
            continue
        fail(f"{blocked_id}: fail-closed admission did not block this source")

    print(
        f"PASS: {len(sources)} collections and {len(works)} works validated; "
        f"{len(admitted)} sources admitted to the approved training set; "
        "unknown, excluded, pending, and third-party-hold sources fail closed."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
