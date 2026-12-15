#!/usr/bin/env python3
"""Acquire additional VOA Learning English lessons and record government exclusions.

Only original VOA article text is kept. Wire-service pages are excluded.
A government site is not treated as public domain unless its own terms say so.
"""
from __future__ import annotations

import hashlib
import json
import re
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent
RAW = ROOT / "raw" / "voa"
MANIFESTS = ROOT / "manifests"
USER_AGENT = "DaisyOpenLanguageCorpus/1.0 (rights-reviewed public-domain acquisition)"
RIGHTS_URL = "https://learningenglish.voanews.com/p/6861.html"
REQUIRED_RIGHTS = "Learning English texts, MP3s, photos and videos are in the public domain."
WIRE = re.compile(r"\b(Reuters|Associated Press|Agence France-Presse|\bAFP\b)\b")
CHROME = re.compile(
    r"Embed share|The code has been copied to your clipboard\.?|"
    r"width px height px|The URL has been copied to your clipboard|"
    r"No media source currently available|Pop-out player|Direct link|Download Lesson \d+|"
    r"\b\d+p\s*\|\s*[\d.]+\s*(?:kB|MB)\b|\b\d+\s*kbps\s*\|\s*MP3\b",
    re.I,
)

LESSONS = [
    {
        "id": "VOA-LE-3111026",
        "title": "Let's Learn English Level 1 Lesson 1: Welcome",
        "url": "https://learningenglish.voanews.com/a/lets-learn-english-lesson-one/3111026.html",
        "skills": ["vocabulary", "dialogue", "language-teaching"],
    },
    {
        "id": "VOA-LE-3966541",
        "title": "Let's Teach English: Introduction",
        "url": "https://learningenglish.voanews.com/a/lets-teach-english-introduction/3966541.html",
        "skills": ["language-teaching", "grammar"],
    },
    {
        "id": "VOA-LE-7165568",
        "title": "Early Literacy: Instructional Classroom Language",
        "url": "https://learningenglish.voanews.com/a/early-literacy-instructional-classroom-language/7165568.html",
        "skills": ["reading-comprehension", "language-teaching", "vocabulary"],
    },
]


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


def fetch(url: str) -> tuple[bytes, str]:
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    last = None
    for attempt in range(3):
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                return response.read(), response.geturl()
        except (urllib.error.URLError, TimeoutError) as exc:
            last = str(exc)
            time.sleep(2 ** attempt)
    raise RuntimeError(last or "download failed")


class TextExtractor(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.skip = 0
        self.depth = 0
        self.parts: list[str] = []

    def handle_starttag(self, tag, attrs):
        if tag in {"script", "style", "noscript"}:
            self.skip += 1
        tokens = dict(attrs).get("class", "").split()
        if tag == "div" and (self.depth or "wsw" in tokens):
            self.depth += 1

    def handle_endtag(self, tag):
        if tag in {"script", "style", "noscript"} and self.skip:
            self.skip -= 1
        if tag == "div" and self.depth:
            self.depth -= 1

    def handle_data(self, data):
        if self.skip or not self.depth:
            return
        text = data.strip()
        if text:
            self.parts.append(text)


def article_text(html: str) -> str:
    parser = TextExtractor()
    parser.feed(html)
    text = re.sub(r"\s+", " ", " ".join(parser.parts)).strip()
    text = CHROME.sub(" ", text)
    text = re.sub(r"Learn the alphabet Listening Quiz.*$", "", text)
    text = re.sub(r"Quiz - Lesson 1:.*$", "", text)
    return re.sub(r"\s+", " ", text).strip()


def publication_year_from_html(html: str) -> int | None:
    dated = re.search(r'pubdate="pubdate" datetime="(20[0-2]\d)', html)
    if not dated:
        dated = re.search(r'datetime="(20[0-2]\d)', html)
    return int(dated.group(1)) if dated else None


def main() -> int:
    RAW.mkdir(parents=True, exist_ok=True)
    MANIFESTS.mkdir(parents=True, exist_ok=True)
    rights_bytes, rights_final = fetch(RIGHTS_URL)
    rights_html = rights_bytes.decode("utf-8", errors="replace")
    rights_path = RAW / "voa-rights-6861.html"
    rights_path.write_bytes(rights_bytes)
    if REQUIRED_RIGHTS not in rights_html:
        record = {
            "source": "VOA_LEARNING_ENGLISH",
            "rightsReviewStatus": "NOT_ACCEPTED",
            "reason": "Observed rights page does not contain the expected public-domain sentence.",
            "rightsUrl": rights_final,
            "sha256": hashlib.sha256(rights_bytes).hexdigest(),
            "acquiredAt": now(),
        }
        (MANIFESTS / "voa-acquisition.json").write_text(json.dumps(record, indent=2) + "\n", encoding="utf-8")
        print("BLOCKED: VOA rights sentence not found", flush=True)
        return 1

    accepted = []
    excluded = []
    for lesson in LESSONS:
        print(f"Acquiring {lesson['id']}", flush=True)
        try:
            payload, final = fetch(lesson["url"])
        except Exception as exc:
            excluded.append({**lesson, "rightsReviewStatus": "NOT_ACCEPTED", "reason": f"download failed: {exc}", "acquiredAt": now()})
            continue
        html = payload.decode("utf-8", errors="replace")
        text = article_text(html)
        reason = None
        if len(text) < 400:
            reason = f"extracted text too short ({len(text)} characters)"
        elif WIRE.search(text):
            reason = "page contains a wire-service marker and was not independently cleared"
        elif "Learning English" not in html and "VOA" not in html:
            reason = "page does not identify itself as VOA Learning English"
        if reason:
            excluded.append({**lesson, "rightsReviewStatus": "NOT_ACCEPTED", "reason": reason, "acquiredAt": now(), "bytes": len(payload)})
            continue
        dated_year = publication_year_from_html(html)
        year = dated_year
        if year is None:
            excluded.append({**lesson, "rightsReviewStatus": "NOT_ACCEPTED", "reason": "no publication year found on the page", "acquiredAt": now()})
            continue
        filename = f"{lesson['id']}.html"
        (RAW / filename).write_bytes(payload)
        text_name = f"{lesson['id']}.txt"
        (RAW / text_name).write_text(text + "\n", encoding="utf-8")
        accepted.append({
            **lesson,
            "source": "VOA Learning English",
            "downloadUrl": final,
            "filename": filename,
            "textFilename": text_name,
            "sha256": hashlib.sha256(payload).hexdigest(),
            "textSha256": hashlib.sha256(text.encode("utf-8")).hexdigest(),
            "bytes": len(payload),
            "publicationYear": year,
            "publicationYearBasis": "voa_pubdate",
            "wordCount": len(text.split()),
            "licenseEvidence": REQUIRED_RIGHTS + " You are allowed to reprint them for educational and commercial purposes, with credit to learningenglish.voanews.com.",
            "rightsEvidenceUrl": RIGHTS_URL,
            "rightsReviewStatus": "ACCEPTED_VOA_OWN_PUBLIC_DOMAIN_TEXT",
            "contentQualityStatus": "EXTRACTED_ARTICLE_TEXT",
            "attribution": "learningenglish.voanews.com",
            "acquiredAt": now(),
            "acquisitionStatus": "DOWNLOADED_RIGHTS_NOTICE_PRESENT",
        })
        time.sleep(1)

    government = {
        "id": "US_FSI_LANGUAGE_COURSES",
        "url": "https://www.livelingua.com/project/fsi",
        "rightsReviewStatus": "NOT_ACCEPTED",
        "acquisitionStatus": "NOT_DOWNLOADED",
        "reason": "The registry points at a third-party mirror. No individual file was shown to be a U.S. government work free of publisher additions, so none were downloaded.",
    }
    state_dept = {
        "id": "STATE_DEPARTMENT_AMERICAN_ENGLISH",
        "url": "https://americanenglish.state.gov/",
        "rightsReviewStatus": "NOT_ACCEPTED",
        "acquisitionStatus": "NOT_DOWNLOADED",
        "reason": "Hosting by a U.S. agency is not a per-document public-domain grant. No individual American English file was cleared, so none were downloaded.",
    }
    manifest = {
        "corpus": "DAISY_OPEN_LANGUAGE_CORPUS",
        "createdAt": now(),
        "rightsPage": {
            "url": rights_final,
            "sha256": hashlib.sha256(rights_bytes).hexdigest(),
            "bytes": len(rights_bytes),
            "requiredSentencePresent": True,
            "sentence": REQUIRED_RIGHTS,
        },
        "works": accepted,
        "excluded": excluded,
        "notDownloaded": [government, state_dept],
    }
    (MANIFESTS / "voa-acquisition.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"VOA accepted {len(accepted)}; excluded {len(excluded)}")
    return 0


def reextract_saved() -> int:
    """Rebuild derived VOA text from the already saved HTML. Does not re-download."""
    manifest_path = MANIFESTS / "voa-acquisition.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    refreshed = []
    for work in manifest.get("works", []):
        payload = (RAW / work["filename"]).read_bytes()
        digest = hashlib.sha256(payload).hexdigest()
        if digest != work["sha256"]:
            raise SystemExit(f"BLOCKED: saved HTML hash changed for {work['id']}")
        html = payload.decode("utf-8", errors="replace")
        text = article_text(html)
        if len(text) < 400:
            raise SystemExit(f"BLOCKED: cleaned text too short for {work['id']} ({len(text)})")
        if WIRE.search(text):
            raise SystemExit(f"BLOCKED: wire-service marker in cleaned text for {work['id']}")
        year = publication_year_from_html(html)
        if year is None:
            raise SystemExit(f"BLOCKED: pubdate missing for {work['id']}")
        text_name = work["textFilename"]
        (RAW / text_name).write_text(text + "\n", encoding="utf-8")
        work["textSha256"] = hashlib.sha256(text.encode("utf-8")).hexdigest()
        work["publicationYear"] = year
        work["publicationYearBasis"] = "voa_pubdate"
        work["wordCount"] = len(text.split())
        work["contentQualityStatus"] = "EXTRACTED_ARTICLE_TEXT_CHROME_REMOVED"
        if "University of Oregon" in text:
            work["partnershipDisclosure"] = (
                "The VOA page states a collaboration with the University of Oregon American English Institute "
                "and the U.S. Department of State. Only this VOA Learning English page was acquired, not the University textbook."
            )
        refreshed.append(work["id"])
    manifest["works"] = manifest["works"]
    manifest["textReextractedAt"] = now()
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"Re-extracted saved VOA text: {refreshed}")
    return 0


if __name__ == "__main__":
    if "--saved" in sys.argv:
        raise SystemExit(reextract_saved())
    raise SystemExit(main())
