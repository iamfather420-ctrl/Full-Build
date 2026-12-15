#!/usr/bin/env python3
"""Turn accepted raw Daisy sources into a segmented, split, trainer-loadable corpus.

Raw files are not modified. Instructional conversations are not invented.
"""
from __future__ import annotations

import hashlib
import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent
RAW_GUTENBERG = ROOT / "raw" / "gutenberg"
RAW_VOA = ROOT / "raw" / "voa"
MANIFESTS = ROOT / "manifests"
CLEAN = ROOT / "cleaned"
DATASETS = ROOT / "datasets"

VALIDATION_IDS = {"PG-14070", "PG-30036", "VOA-LE-3966541"}
TEST_IDS = {"PG-15097", "PG-22577", "VOA-LE-7165568"}
# Year, basis, evidence that must occur in the acquired file, and a note.
# Gutenberg release years are not used when the edition prints its own year.
EDITION_YEAR = {
    "PG-14006": (1895, "title_page_year", r"NASHVILLE, TENN\.\s+1895", "Title page prints 1895. The preface is signed Nashville, January 1896."),
    "PG-11615": (1851, "preface_dateline", r"LYNN, MASS\., 1851", "Preface dateline: Goold Brown, Lynn, Mass., 1851."),
    "PG-14070": (1829, "copyright_deposit", r"A\.D\. 1829", "Copyright deposit dated 22 August 1829 for the eleventh edition. A later 1833 date belongs to a separate elocution essay in the same file."),
    "PG-7188": (1896, "revised_edition_title_page", r"Revised Edition, 1896", "Title page: Revised Edition, 1896."),
    "PG-15097": (1812, "title_page_of_this_edition", r"HIS GRAMMAR OF THE ENGLISH LANGUAGE\.\s+1812", "This file is the 1812 abstracted edition. It does not print 1755 as its title-page year."),
    "PG-30036": (1918, "copyright_page", r"COPYRIGHT, 1918", "Title page and copyright page print 1918. That historical notice is not a modern added copyright."),
    "PG-22577": (2007, "gutenberg_release_year_imprint_absent", r"September 11, 2007", "No imprint year is printed. 1909 and 1910 occur only as letter-writing examples. 2007 is the Project Gutenberg release year, not an original edition year."),
}
SKILL_RULES = [
    ("punctuation", re.compile(r"\b(comma|semicolon|punctuation|apostrophe)\b", re.I)),
    ("phonetics", re.compile(r"\b(pronunciation|phonetic|vowel sound|consonant sound)\b", re.I)),
    ("morphology", re.compile(r"\b(plural|suffix|prefix|inflection|derivation)\b", re.I)),
    ("syntax", re.compile(r"\b(clause|phrase|subject|predicate|syntax)\b", re.I)),
    ("composition", re.compile(r"\b(composition|paragraph|essay|writing)\b", re.I)),
    ("vocabulary", re.compile(r"\b(vocabulary|synonym|definition|word study)\b", re.I)),
    ("reading-comprehension", re.compile(r"\b(reading|comprehension|passage)\b", re.I)),
    ("dialogue", re.compile(r"\b(dialogue|conversation)\b", re.I)),
    ("grammar", re.compile(r"\b(grammar|verb|noun|adjective|tense|sentence)\b", re.I)),
]


def sha256_bytes(payload: bytes) -> str:
    return hashlib.sha256(payload).hexdigest()


def sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def body_of_gutenberg(text: str) -> str:
    start = re.search(r"\*\*\*\s*START OF THE PROJECT GUTENBERG EBOOK.*?\*\*\*", text, re.I)
    end = re.search(r"\*\*\*\s*END OF THE PROJECT GUTENBERG EBOOK", text, re.I)
    if not start or not end or end.start() <= start.end():
        raise RuntimeError("could not isolate Gutenberg body")
    return text[start.end():end.start()].strip()


def segments(text: str) -> list[str]:
    chunks = re.split(r"\n(?=(?:CHAPTER|LECTURE|LESSON|PART)\b[^\n]{0,80}\n)", text)
    units: list[str] = []
    for chunk in chunks:
        words = chunk.split()
        if len(words) < 80:
            continue
        for offset in range(0, len(words), 900):
            piece = " ".join(words[offset:offset + 900]).strip()
            if len(piece.split()) >= 80:
                units.append(piece)
    if units:
        return units
    words = text.split()
    if len(words) >= 40:
        return [" ".join(words)]
    return []


def publication_year(work_id: str, full_text: str) -> tuple[int, str, str]:
    year, basis, pattern, note = EDITION_YEAR[work_id]
    if not re.search(pattern, full_text):
        raise RuntimeError(f"edition-year evidence missing for {work_id}")
    return year, basis, note


def skills_for(text: str, defaults: list[str]) -> list[str]:
    found = [name for name, pattern in SKILL_RULES if pattern.search(text)]
    ordered = []
    for name in defaults + found:
        if name not in ordered:
            ordered.append(name)
    return ordered[:6] or ["grammar"]


def split_for(document_id: str) -> str:
    if document_id in TEST_IDS:
        return "test"
    if document_id in VALIDATION_IDS:
        return "validation"
    return "train"


def add_document(documents: list[dict], document: dict) -> None:
    documents.append(document)


def main() -> int:
    gutenberg = json.loads((MANIFESTS / "gutenberg-acquisition.json").read_text(encoding="utf-8"))
    voa = json.loads((MANIFESTS / "voa-acquisition.json").read_text(encoding="utf-8"))
    documents = []
    for work in gutenberg["works"]:
        if work.get("rightsReviewStatus") != "ACCEPTED_USA_PUBLIC_DOMAIN":
            continue
        raw = (RAW_GUTENBERG / work["filename"]).read_bytes()
        if sha256_bytes(raw) != work["sha256"]:
            raise SystemExit(f"BLOCKED: raw hash mismatch for {work['id']}")
        text = raw.decode("utf-8-sig")
        year, basis, note = publication_year(work["id"], text)
        add_document(documents, {
            "id": work["id"],
            "title": work["title"],
            "author": "; ".join(work["authors"]),
            "publicationYear": year,
            "publicationYearBasis": basis,
            "publicationYearNote": note,
            "gutenbergReleaseYear": work.get("releaseYear"),
            "sourceUrl": work["sourceUrl"],
            "sourceSha256": work["sha256"],
            "sourceRelativePath": f"raw/gutenberg/{work['filename']}",
            "rightsEvidence": f"{work['licenseEvidence']} {work['headerGrant']}",
            "rightsEvidenceUrl": work["rdfUrl"],
            "licenseStatus": "PUBLIC_DOMAIN_USA_PROJECT_GUTENBERG",
            "body": body_of_gutenberg(text),
            "skills": ["grammar", "syntax", "composition"],
            "issuer": "Project Gutenberg",
        })
    for work in voa.get("works", []):
        if work.get("rightsReviewStatus") != "ACCEPTED_VOA_OWN_PUBLIC_DOMAIN_TEXT":
            continue
        text = (RAW_VOA / work["textFilename"]).read_text(encoding="utf-8").strip()
        if sha256_text(text) != work["textSha256"]:
            raise SystemExit(f"BLOCKED: VOA text hash mismatch for {work['id']}")
        add_document(documents, {
            "id": work["id"],
            "title": work["title"],
            "author": "Voice of America Learning English",
            "publicationYear": work["publicationYear"],
            "publicationYearBasis": "voa_pubdate",
            "publicationYearNote": "Year taken from the article time[pubdate], not from an embedded media timestamp.",
            "sourceUrl": work["url"],
            "sourceSha256": work["sha256"],
            "sourceRelativePath": f"raw/voa/{work['filename']}",
            "rightsEvidence": work["licenseEvidence"],
            "rightsEvidenceUrl": work["rightsEvidenceUrl"],
            "licenseStatus": "PUBLIC_DOMAIN_US_VOA_LEARNING_ENGLISH",
            "body": text,
            "skills": work["skills"],
            "issuer": "Voice of America",
        })

    seen_passages: dict[str, str] = {}
    segments_out = []
    trainer_rows = []
    dropped_duplicates = 0
    for document in documents:
        split = split_for(document["id"])
        pieces = segments(document["body"])
        if not pieces:
            raise SystemExit(f"BLOCKED: no educational segments for {document['id']}")
        kept = 0
        for index, piece in enumerate(pieces, 1):
            normalized = re.sub(r"\s+", " ", piece).strip().lower()
            digest = sha256_text(normalized)
            owner = seen_passages.get(digest)
            if owner:
                dropped_duplicates += 1
                continue
            seen_passages[digest] = document["id"]
            record_id = f"{document['id']}-u{index:04d}"
            text_hash = sha256_text(piece)
            segments_out.append({
                "documentId": document["id"],
                "recordId": record_id,
                "split": split,
                "title": document["title"],
                "author": document["author"],
                "publicationYear": document["publicationYear"],
                "publicationYearBasis": document["publicationYearBasis"],
                "issuer": document["issuer"],
                "skills": skills_for(piece, document["skills"]),
                "sourceUrl": document["sourceUrl"],
                "sourceSha256": document["sourceSha256"],
                "textSha256": text_hash,
                "licenseStatus": document["licenseStatus"],
                "rightsReviewStatus": "ACCEPTED",
                "derivedFrom": "source-text-segment",
                "notAnInstructionalConversation": True,
                "text": piece,
            })
            trainer_rows.append({
                "schema": "daisy-plain-text-lm-record/v1",
                "recordId": record_id,
                "split": split,
                "sourceId": document["id"],
                "sourceTitle": document["title"],
                "author": document["author"],
                "publicationYear": document["publicationYear"],
                "sourceUrl": document["sourceUrl"],
                "sourceSha256": document["sourceSha256"],
                "textSha256": text_hash,
                "text": piece,
                "rightsEvidence": document["rightsEvidence"],
                "rightsEvidenceUrl": document["rightsEvidenceUrl"],
                "licenseStatus": document["licenseStatus"],
                "trainingEligible": True,
            })
            kept += 1
        if kept == 0:
            raise SystemExit(f"BLOCKED: all segments dropped for {document['id']}")

    CLEAN.mkdir(parents=True, exist_ok=True)
    DATASETS.mkdir(parents=True, exist_ok=True)
    (CLEAN / "segments.jsonl").write_text("".join(json.dumps(row, ensure_ascii=False) + "\n" for row in segments_out), encoding="utf-8")
    for split in ("train", "validation", "test"):
        rows = [row for row in trainer_rows if row["split"] == split]
        (DATASETS / f"{split}.jsonl").write_text("".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows), encoding="utf-8")
    corpus_path = DATASETS / "language-model-corpus.jsonl"
    corpus_path.write_text("".join(json.dumps(row, ensure_ascii=False) + "\n" for row in trainer_rows), encoding="utf-8")
    counts = {split: sum(1 for row in trainer_rows if row["split"] == split) for split in ("train", "validation", "test")}
    sources = {split: sorted({row["sourceId"] for row in trainer_rows if row["split"] == split}) for split in counts}
    manifest = {
        "createdAt": datetime.now(timezone.utc).isoformat(),
        "documents": len(documents),
        "segments": len(trainer_rows),
        "droppedDuplicatePassages": dropped_duplicates,
        "splitCounts": counts,
        "splitSources": sources,
        "documentsDetail": [
            {
                "id": document["id"],
                "publicationYear": document["publicationYear"],
                "publicationYearBasis": document["publicationYearBasis"],
                "publicationYearNote": document["publicationYearNote"],
                "gutenbergReleaseYear": document.get("gutenbergReleaseYear"),
                "sourceSha256": document["sourceSha256"],
                "licenseStatus": document["licenseStatus"],
            }
            for document in documents
        ],
        "corpusSha256": sha256_bytes(corpus_path.read_bytes()),
        "assignment": (
            "Document-level only. Train: PG-11615, PG-14006, PG-7188, VOA-LE-3111026. "
            "Validation: PG-14070, PG-30036, VOA-LE-3966541. "
            "Test: PG-15097, PG-22577, VOA-LE-7165568. "
            "No document is split across sets."
        ),
        "trainingRunStarted": False,
    }
    (MANIFESTS / "corpus-build.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    write_training_audit(corpus_path, manifest["corpusSha256"], documents)
    write_provenance(gutenberg, voa, manifest)
    write_hash_manifest()
    print(json.dumps({k: manifest[k] for k in ("documents", "segments", "droppedDuplicatePassages", "splitCounts", "splitSources", "corpusSha256", "trainingRunStarted")}, indent=2))
    return 0


def write_training_audit(corpus_path: Path, corpus_sha: str, documents: list[dict]) -> None:
    """Recompute the dataset and source hashes. Do not paste an expected digest in."""
    if sha256_bytes(corpus_path.read_bytes()) != corpus_sha:
        raise SystemExit("BLOCKED: corpus hash changed while the audit was being written")
    seen: set[str] = set()
    source_files = []
    for document in documents:
        if document["id"] in seen:
            continue
        seen.add(document["id"])
        relative = document["sourceRelativePath"]
        payload = (ROOT / relative).read_bytes()
        digest = sha256_bytes(payload)
        if digest != document["sourceSha256"]:
            raise SystemExit(f"BLOCKED: source hash mismatch for {document['id']}")
        source_files.append({"sourceId": document["id"], "path": relative, "sha256": digest})
    audit = {
        "schema": "daisy-open-language-corpus-audit/v1",
        "documentId": "daisy-open-language-corpus",
        "datasetPath": "datasets/language-model-corpus.jsonl",
        "datasetSha256": corpus_sha,
        "sourceFiles": source_files,
        "trainingAuthorized": False,
        "note": "datasetSha256 is the SHA-256 of the corpus file bytes. The trainer must recompute it; this file is not a substitute for that check.",
    }
    (MANIFESTS / "language-model-audit.json").write_text(json.dumps(audit, indent=2) + "\n", encoding="utf-8")


def write_provenance(gutenberg: dict, voa: dict, build: dict) -> None:
    excluded = list(gutenberg.get("excluded", [])) + list(gutenberg.get("failures", []))
    excluded += list(voa.get("excluded", [])) + list(voa.get("notDownloaded", []))
    provenance = {
        "corpus": "DAISY_OPEN_LANGUAGE_CORPUS",
        "createdAt": build["createdAt"],
        "rawTextIsNotAnInstructionalConversation": True,
        "derivedRecords": "cleaned/segments.jsonl and datasets/*.jsonl are source-text segments, not manufactured dialogues",
        "trainingRunStarted": False,
        "documents": build["documentsDetail"],
        "excludedOrNotDownloaded": excluded,
        "splits": build["splitSources"],
        "corpusSha256": build["corpusSha256"],
    }
    (MANIFESTS / "provenance.json").write_text(json.dumps(provenance, indent=2) + "\n", encoding="utf-8")


def write_hash_manifest() -> None:
    files = []
    for path in sorted(ROOT.rglob("*")):
        if not path.is_file():
            continue
        if "__pycache__" in path.parts or path.name == "sha256-manifest.json":
            continue
        payload = path.read_bytes()
        files.append({
            "path": str(path.relative_to(ROOT)),
            "bytes": len(payload),
            "sha256": sha256_bytes(payload),
        })
    document = {
        "corpus": "DAISY_OPEN_LANGUAGE_CORPUS",
        "createdAt": datetime.now(timezone.utc).isoformat(),
        "fileCount": len(files),
        "files": files,
    }
    (MANIFESTS / "sha256-manifest.json").write_text(json.dumps(document, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    if "--hashes-only" in sys.argv:
        write_hash_manifest()
    else:
        raise SystemExit(main())
