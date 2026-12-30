# Daisy Open Language Corpus

This directory holds the source-controlled registry, owner-approval record, and provenance for Daisy's language-model training sources. It does **not** claim that a model has been trained.

## Owner decisions — 2026-12-30

The owner's approved source list is recorded in [owner-approval.json](./owner-approval.json). A source enters the approved training set only when that record names it, provenance is complete, and the work status is `OWNER_APPROVED`.

Approved Project Gutenberg grammar books, each recorded from its catalog page as `Public domain in the USA.`:

- PG-14006, PG-11615, PG-14070, PG-7188, PG-15097, PG-30036, PG-22577

Approved VOA Learning English pages, with required attribution to `learningenglish.voanews.com`:

- VOA-LE-3111026
- VOA-LE-7165568 (linked third-party PDFs excluded)
- VOA-LE-3966541 is owner-approved but held as `APPROVED_PENDING_THIRD_PARTY_RIGHTS_CHECK` because it is based on a State Department / University of Oregon text

The six Library of Congress grammar books are owner-approved. Each book has an explicit approval record dated 2026-12-30 with the decision text `Add the six LOC books to the approved list`. Rights statements and checksums are preserved. Documented quality caveats stay as flags:

- Bullions (`LOC-31022301`): incomplete extract
- Vickroy (`LOC-11018039`): proof edition
- Lewis (`LOC-tmp96027691`): London co-edition and 2006 preservation notice

`SOLVEX_OWNED_VERIFIED_DOCS` records owner-authored SOLVEX architecture and verified documentation from this repository. Each document has a path, git SHA, and SHA-256. Daisy-specific docs, third-party vendored files, lockfiles, secrets, and generated logs are excluded.

Excluded by the owner, with the historical records kept:

- PG-37134, The Elements of Style
- FSI materials acquired through Live Lingua
- americanenglish.state.gov
- OpenStax
- LibreTexts
- PleIAs

No third party means first-party only. This corpus does not add or reference vendored open-source training code.

Training authorization still needs the owner's signing key. This directory does not install a trust-root key or sign a training authorization. `trainingEligible` remains false.

## Acquisition principles

1. Verify rights at the work or document level. A site's general openness is not enough.
2. Project Gutenberg rights are verified from the catalog page Copyright field. The text files do not contain the phrase `Public domain in the USA.`; they say that no one owns a U.S. copyright. Acquisition fails closed unless the catalog field is exactly `Public domain in the USA.`
3. Keep the original raw file separate from cleaned training text. Strip the Project Gutenberg header, license, and trademark footer from training text. Checksum both files.
4. Preserve source ID, URL, edition, retrieval timestamp, rights statement, raw SHA-256, cleaned SHA-256, word count, and derived-versus-original markers. See [provenance.json](./provenance.json).
5. Unknown sources fail closed. Hosting on a government or educational website is not automatic rights clearance.
6. Keep original material distinguishable from derived training material.
7. Do not commit copyrighted book text or large downloaded corpora. Commit manifests, scripts, hashes, review decisions, and small fixtures.

## Validation

```bash
python training/daisy-corpus/validate_sources.py
python training/daisy-corpus/test_corpus.py
```

Acquisition, when an operator later runs it, writes raw, cleaned, and catalog files outside Git:

```bash
python training/daisy-corpus/acquire_gutenberg.py artifacts/daisy-gutenberg-batch
```

This stage does not start training.
