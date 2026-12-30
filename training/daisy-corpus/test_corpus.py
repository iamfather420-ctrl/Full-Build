#!/usr/bin/env python3
"""Registry, rights, stripping, and fail-closed admission tests."""
from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from acquire_gutenberg import APPROVED_GUTENBERG_IDS, acquire_work
from provenance import (
    AdmissionBlocked,
    admit_source,
    approved_training_set,
    load_owner_approval,
    load_provenance,
    load_registry,
    strip_gutenberg_boilerplate,
    verify_gutenberg_catalog_rights,
)
from validate_sources import main as validate_main

FIXTURES = ROOT / "fixtures"


class RegistryStateTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.registry = load_registry()
        cls.owner = load_owner_approval()
        cls.provenance = load_provenance()
        cls.sources = {row["id"]: row for row in cls.registry["sources"]}
        cls.works = {row["id"]: row for row in cls.registry["works"]}

    def test_validator_passes(self) -> None:
        self.assertEqual(validate_main(), 0)

    def test_excluded_records_are_kept_with_reason_and_date(self) -> None:
        for source_id in (
            "US_FSI_LANGUAGE_COURSES",
            "AMERICANENGLISH_STATE_GOV",
            "OPENSTAX",
            "LIBRETEXTS",
            "PLEIAS_COMMON_CORPUS",
            "ENGLISH_PUBLIC_DOMAIN_BOOKS",
        ):
            source = self.sources[source_id]
            self.assertEqual(source["status"], "EXCLUDED_BY_OWNER")
            self.assertEqual(source["exclusion"]["excludedOn"], "2026-12-30")
            self.assertTrue(source["exclusion"]["reason"])
        work = self.works["PG-37134"]
        self.assertEqual(work["status"], "EXCLUDED_BY_OWNER")
        self.assertEqual(work["exclusion"]["excludedOn"], "2026-12-30")
        self.assertIn("Elements of Style", work["exclusion"]["reason"])

    def test_approved_gutenberg_and_voa_works_are_present(self) -> None:
        for work_id in (
            "PG-14006",
            "PG-11615",
            "PG-14070",
            "PG-7188",
            "PG-15097",
            "PG-30036",
            "PG-22577",
        ):
            work = self.works[work_id]
            self.assertEqual(work["status"], "OWNER_APPROVED")
            self.assertEqual(work["catalogRightsStatement"], "Public domain in the USA.")
        for work_id in ("VOA-LE-3111026", "VOA-LE-7165568"):
            work = self.works[work_id]
            self.assertEqual(work["status"], "OWNER_APPROVED")
            self.assertEqual(work["requiredAttribution"], "learningenglish.voanews.com")
        pending = self.works["VOA-LE-3966541"]
        self.assertEqual(pending["status"], "APPROVED_PENDING_THIRD_PARTY_RIGHTS_CHECK")
        self.assertIn("University of Oregon", pending["thirdPartyNote"])

    def test_linked_third_party_pdfs_from_7165568_are_excluded(self) -> None:
        excluded = " ".join(self.works["VOA-LE-7165568"]["excludedLinkedDocuments"])
        for host in ("lincs.ed.gov", "readingrockets.org", "aft.org", "eric.ed.gov"):
            self.assertIn(host, excluded)

    def test_loc_books_are_owner_approved_with_preserved_caveats(self) -> None:
        self.assertEqual(self.sources["LOC_ENGLISH_GRAMMAR_SIX_BOOKS"]["status"], "APPROVED_DOCUMENTS_ONLY")
        approvals = {row["sourceId"]: row for row in self.owner["locBookApprovals"]}
        for work_id in (
            "LOC-24000690",
            "LOC-10033634",
            "LOC-tmp96027691",
            "LOC-11018039",
            "LOC-40017591",
            "LOC-31022301",
        ):
            work = self.works[work_id]
            self.assertEqual(work["status"], "OWNER_APPROVED")
            self.assertTrue(work["rightsStatement"].startswith("The books in this collection are in the public domain"))
            self.assertEqual(len(work["pdfSha256"]), 64)
            self.assertEqual(len(work["textSha256"]), 64)
            self.assertIs(work["trainingEligible"], False)
            self.assertEqual(approvals[work_id]["decision"], "Add the six LOC books to the approved list")
            self.assertEqual(approvals[work_id]["approvedOn"], "2026-12-30")
        self.assertTrue(any("incomplete" in flag for flag in self.works["LOC-31022301"]["qualityFlags"]))
        self.assertTrue(any("PROOF EDITION" in flag for flag in self.works["LOC-11018039"]["qualityFlags"]))
        lewis_flags = " ".join(self.works["LOC-tmp96027691"]["qualityFlags"])
        self.assertIn("London", lewis_flags)
        self.assertIn("2006", lewis_flags)

    def test_solvex_owned_verified_docs_are_recorded(self) -> None:
        self.assertEqual(self.sources["SOLVEX_OWNED_VERIFIED_DOCS"]["status"], "APPROVED_DOCUMENTS_ONLY")
        solvex_works = [work for work in self.works.values() if work["id"].startswith("SOLVEX-DOC-")]
        self.assertGreaterEqual(len(solvex_works), 1)
        for work in solvex_works:
            self.assertEqual(work["status"], "OWNER_APPROVED")
            self.assertTrue(work["path"].startswith("docs/"))
            self.assertEqual(len(work["gitSha"]), 40)
            self.assertEqual(len(work["sha256"]), 64)
            self.assertNotIn("daisy", work["path"].lower())

    def test_approved_training_set_excludes_pending_and_excluded(self) -> None:
        admitted = approved_training_set(
            registry=self.registry,
            provenance=self.provenance,
            owner_approval=self.owner,
        )
        self.assertEqual(admitted, self.registry["approvedTrainingSet"])
        self.assertNotIn("VOA-LE-3966541", admitted)
        self.assertNotIn("PG-37134", admitted)
        self.assertIn("LOC-24000690", admitted)
        self.assertTrue(any(item.startswith("SOLVEX-DOC-") for item in admitted))


class RightsCheckTests(unittest.TestCase):
    def test_catalog_public_domain_statement_passes(self) -> None:
        html = (FIXTURES / "pg-catalog-pass.html").read_text(encoding="utf-8")
        self.assertEqual(
            verify_gutenberg_catalog_rights(html),
            "Public domain in the USA.",
        )

    def test_catalog_without_usa_public_domain_statement_fails_closed(self) -> None:
        html = (FIXTURES / "pg-catalog-fail.html").read_text(encoding="utf-8")
        with self.assertRaises(AdmissionBlocked) as raised:
            verify_gutenberg_catalog_rights(html)
        self.assertIn("Public domain in the USA.", str(raised.exception))

    def test_text_phrase_does_not_override_failed_catalog_rights(self) -> None:
        catalog = (FIXTURES / "pg-catalog-fail.html").read_text(encoding="utf-8")
        raw = (FIXTURES / "pg-sample-text-claiming-usa-pd.txt").read_text(encoding="utf-8")
        self.assertIn("Public domain in the USA.", raw)
        with self.assertRaises(AdmissionBlocked):
            verify_gutenberg_catalog_rights(catalog)

    def test_missing_catalog_rights_field_fails_closed(self) -> None:
        with self.assertRaises(AdmissionBlocked):
            verify_gutenberg_catalog_rights("<html><body>no rights field</body></html>")


class HeaderStrippingTests(unittest.TestCase):
    def test_strips_header_license_and_trademark_footer(self) -> None:
        raw = (FIXTURES / "pg-sample-raw.txt").read_text(encoding="utf-8")
        cleaned = strip_gutenberg_boilerplate(raw)
        self.assertIn("A sentence is a group of words expressing a complete thought.", cleaned)
        self.assertNotIn("START OF THE PROJECT GUTENBERG", cleaned.upper())
        self.assertNotIn("END OF THE PROJECT GUTENBERG", cleaned.upper())
        self.assertNotIn("Project Gutenberg License", cleaned)
        self.assertNotIn("Project Gutenberg Literary Archive Foundation", cleaned)
        self.assertNotIn("no one owns a United States copyright", cleaned.lower())
        self.assertTrue(raw.startswith("The Project Gutenberg eBook"))

    def test_missing_markers_fail_closed(self) -> None:
        with self.assertRaises(AdmissionBlocked):
            strip_gutenberg_boilerplate("plain text without gutenberg markers")


class FailClosedAdmissionTests(unittest.TestCase):
    def test_unknown_source_fails_closed(self) -> None:
        with self.assertRaises(AdmissionBlocked) as raised:
            admit_source("PG-99999")
        self.assertIn("unknown source", str(raised.exception))

    def test_empty_source_id_fails_closed(self) -> None:
        with self.assertRaises(AdmissionBlocked):
            admit_source("")

    def test_excluded_pending_and_third_party_hold_fail_closed(self) -> None:
        for source_id in ("PG-37134", "VOA-LE-3966541"):
            with self.assertRaises(AdmissionBlocked):
                admit_source(source_id)

    def test_owner_approved_source_with_provenance_is_admitted(self) -> None:
        work = admit_source("PG-14006")
        self.assertEqual(work["id"], "PG-14006")
        loc = admit_source("LOC-24000690")
        self.assertEqual(loc["status"], "OWNER_APPROVED")

    def test_missing_owner_approval_fails_closed(self) -> None:
        registry = load_registry()
        provenance = load_provenance()
        owner = load_owner_approval()
        owner = json.loads(json.dumps(owner))
        owner["approvedSourceIds"] = [
            item for item in owner["approvedSourceIds"] if item != "PG-14006"
        ]
        with self.assertRaises(AdmissionBlocked) as raised:
            admit_source(
                "PG-14006",
                registry=registry,
                provenance=provenance,
                owner_approval=owner,
            )
        self.assertIn("owner-approval", str(raised.exception))


class FirstPartyBoundaryTests(unittest.TestCase):
    def test_pr_corpus_files_do_not_reference_vendored_training_code(self) -> None:
        forbidden = ("nanochat", "llm.c", "nanogpt")
        for path in ROOT.rglob("*"):
            if not path.is_file() or path.name in {"test_corpus.py", "validate_sources.py"}:
                continue
            if path.suffix not in {".py", ".json", ".md", ".txt", ".html"}:
                continue
            text = path.read_text(encoding="utf-8", errors="ignore").lower()
            for marker in forbidden:
                self.assertNotIn(marker, text, f"{path} references {marker}")


class AcquisitionHelperTests(unittest.TestCase):
    def test_approved_gutenberg_batch_omits_excluded_title(self) -> None:
        self.assertNotIn("PG-37134", APPROVED_GUTENBERG_IDS)
        self.assertEqual(len(APPROVED_GUTENBERG_IDS), 7)

    def test_acquire_work_uses_catalog_rights_and_keeps_raw_separate(self) -> None:
        catalog = (FIXTURES / "pg-catalog-pass.html").read_bytes()
        raw = (FIXTURES / "pg-sample-raw.txt").read_bytes()
        # Pad the fixture so the size gate used for live downloads is not the subject of this unit test.
        padded = raw + (b"\n" * 2000)

        def fake_fetch(url: str) -> tuple[bytes, str]:
            if url.endswith("/ebooks/14006"):
                return catalog, url
            return padded, url

        work = {
            "id": "PG-14006",
            "title": "An English Grammar",
            "authors": ["William Malone Baskervill"],
            "url": "https://www.gutenberg.org/ebooks/14006",
            "textUrl": "https://www.gutenberg.org/cache/epub/14006/pg14006.txt",
            "edition": "fixture",
            "status": "OWNER_APPROVED",
        }
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            record = acquire_work(work, out, fetch_fn=fake_fetch)
            self.assertEqual(record["rightsStatement"], "Public domain in the USA.")
            self.assertTrue((out / record["rawFilename"]).is_file())
            self.assertTrue((out / record["cleanedFilename"]).is_file())
            self.assertNotEqual(record["rawSha256"], record["cleanedSha256"])
            cleaned = (out / record["cleanedFilename"]).read_text(encoding="utf-8")
            self.assertNotIn("Project Gutenberg License", cleaned)
            raw_kept = (out / record["rawFilename"]).read_bytes()
            self.assertEqual(raw_kept, padded)


if __name__ == "__main__":
    unittest.main()
