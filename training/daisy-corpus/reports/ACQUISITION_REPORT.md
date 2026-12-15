# Daisy corpus acquisition report

The trainer hash binding and the evaluation split were corrected after this acquisition. Current hashes, split assignments, and the preflight result are in [DATASET_HASH_AND_SPLITS.md](./DATASET_HASH_AND_SPLITS.md). Figures below are the first build, not the current corpus file.

Status: corpus files exist, hashes were calculated, the trainer loader accepted the dataset, and no training run was started.

- Gutenberg batch acquired at: 2026-12-15T13:25:46.576734+00:00
- VOA text re-extracted at: 2026-12-15T13:34:56.582235+00:00
- Corpus built at: 2026-12-15T13:35:20.787591+00:00
- Loader validation at: 2026-12-15T13:35:28.706470+00:00
- Documents: 10
- Segments: 1841
- Duplicate passages dropped: 0
- Split counts: train 1797, validation 25, test 19
- Corpus SHA-256 (`datasets/language-model-corpus.jsonl`): `fadd2398ad328801eb143eecaf237721b489b5fba048ad9cd39536c460e9f06d`
- Training run started: false
- Checkpoints written by validation: 0

## Gutenberg works

Each text file was kept only after its RDF `dcterms:rights` was exactly `Public domain in the USA.` and the file contained the per-ebook United States reuse grant plus the start and end markers. The collection sentence "Nearly all the individual works..." was recorded and was not treated as per-title clearance. Rights scope is the United States, not worldwide. Historical in-body copyright lines are expired notices on these editions, not modern additions.

| ID | Bytes | SHA-256 | Edition year | Basis |
|---|---:|---|---:|---|
| PG-14006 | 580812 | `21595f1f94403d10a6a0f4ec910f27ccc8aba95da89a730bc64029a70161a614` | 1895 | title_page_year |
| PG-11615 | 6374573 | `73dfd2dd5baed7e23eff1612ecd5fbfe5d22b4e9fc6e8960cfc3b6f45fce0df0` | 1851 | preface_dateline |
| PG-14070 | 689323 | `6deaa11776b99dc579e76a20ff77af9847ace885f19f3dd57ee54c9b0b1ff3f1` | 1829 | copyright_deposit |
| PG-22577 | 423312 | `099c07a6909368f0532d96c91e05c62aaf7a6195755e804f3b2ae7e124e4676d` | 2007 | gutenberg_release_year_imprint_absent |
| PG-7188 | 711229 | `1f637a294a12007b35dfb17f5e2fe7a2918ddab2e08803126a0d86ba258434a9` | 1896 | revised_edition_title_page |
| PG-15097 | 126765 | `f95313de52689e2f4be1711b42c40268b02ef5c93a3a0465af88b499267a2ccc` | 1812 | title_page_of_this_edition |
| PG-30036 | 142554 | `0768c32f407f8874b71af7e27a4a863863716e62f9e7f8faec5036c5328e65f8` | 1918 | copyright_page |

PG-22577 has no printed imprint year. 1909 and 1910 appear only as sample dates in letter-writing exercises. The trainer field uses 2007, the Project Gutenberg release year, and the provenance labels that basis `gutenberg_release_year_imprint_absent`. It is not an original Appleton edition year.

PG-15097's trainer year is 1812 because that is the year printed on this abstracted edition, not 1755.

PG-14070's trainer year is the 22 August 1829 copyright deposit of the eleventh edition. A later 1833 date in the file belongs to a separate elocution essay.

## Excluded and not downloaded

- `PG-37134` — EXCLUDED_BY_CORPUS_POLICY: Explicitly excluded from this corpus. The Elements of Style is not part of the approved seven-book set.
- `US_FSI_LANGUAGE_COURSES` — NOT_DOWNLOADED: The registry points at a third-party mirror. No individual file was shown to be a U.S. government work free of publisher additions, so none were downloaded.
- `STATE_DEPARTMENT_AMERICAN_ENGLISH` — NOT_DOWNLOADED: Hosting by a U.S. agency is not a per-document public-domain grant. No individual American English file was cleared, so none were downloaded.

OpenStax, LibreTexts, PleIAs Common Corpus, and PleIAs English-PD were not ingested. The registry still marks them discovery-only or document-level review. No individual license was cleared.

PG-37134 was not downloaded. `raw/gutenberg/PG-37134.txt` is absent.

## VOA Learning English

Rights page: https://learningenglish.voanews.com/p/6861.html
Rights page SHA-256: `26dfa0d876ee5a563adb64fb1fdc3216d60a8b57e53b21e37501f0af763b20d2` (38687 bytes)
Required sentence present: Learning English texts, MP3s, photos and videos are in the public domain.

Wire-service markers (Reuters, Associated Press, Agence France-Presse, AFP) were rejected. Player-chrome sentences were removed from the derived text. The saved HTML bytes were not rewritten.

| ID | Year | Words | HTML SHA-256 | Derived text SHA-256 |
|---|---:|---:|---|---|
| VOA-LE-3111026 | 2019 | 116 | `af38ad8b19e2a17c42b688fe35772b2bacdc15665c283546e7bb1304613ce58d` | `e90837723d1f1e62cc527eaab4c61f093a86ee06ceb1e2efc9daf2552a5aaab7` |
| VOA-LE-3966541 | 2017 | 937 | `dc9b01eec58228656707614dae5be39d0221db3b27df3b0674d779604bdecce6` | `bd4b9aef3e1bfa3fd1287dd715b15774dd5093335f3858f87e2f6b13f0cf28a6` |
| VOA-LE-7165568 | 2023 | 1129 | `db74a45c21ff6a29bb57ffdcfedb468cd8b6ecaf072e12f72cb01698664b3b3b` | `47ca2c1440caea5b6b69d799186092c7a58daec0ed8eb8222400b02467e7d91a` |

VOA-LE-3111026 is one short lesson. Most of the page is a video player; the derived text is the dialogue plus the VOA titles, 116 words, one training segment.

VOA-LE-3966541 states a collaboration with the University of Oregon American English Institute and the U.S. Department of State. Only that VOA Learning English page was acquired, not the University textbook.

The VOA source entry remains `PRIORITY_CANDIDATE`. These three pages are accepted documents. That is not a blanket clearance for every page on the site.

## Splits

PG-30036 validation; PG-15097 test; every other accepted document train. No document is split across sets.

- train: PG-11615, PG-14006, PG-14070, PG-22577, PG-7188, VOA-LE-3111026, VOA-LE-3966541, VOA-LE-7165568
- validation: PG-30036
- test: PG-15097

Segments of one document stay in one split. Passage dedupe keeps the first owner. No manufactured instructional conversations were written. `cleaned/segments.jsonl` is the derived, skill-tagged text. `datasets/train.jsonl`, `validation.jsonl`, `test.jsonl`, and `language-model-corpus.jsonl` are the closed trainer schema `daisy-plain-text-lm-record/v1`.

## Validation

```
PASS: 7 source candidates structurally valid; 0 sources granted blanket rights clearance.
PASS: 1841 trainer records from 10 documents; corpus fadd2398ad328801eb143eecaf237721b489b5fba048ad9cd39536c460e9f06d
splits train=8 validation=1 test=1 documents
checkpoint paths touched by this validator: 0 inspected, none written
```

`python3 training/daisy-smollm2/train_text.py` with `DAISY_LM_TRAIN_FILE` pointed at this corpus exited 2 before loading a model:

```
BLOCKED: Dataset content hash does not match the manifest.
```

The cryptographic gate in `training/daisy-smollm2/training_gate.py` is still pinned to the Library of Congress corpus. It was not weakened and no checkpoint was written.

## Commands

Rebuild and check, from the repository root:

```
python3 training/daisy-corpus/validate_sources.py
python3 training/daisy-corpus/build_corpus.py
python3 training/daisy-corpus/validate_corpus.py
```

Load path used by the trainer, without starting optimization:

```
python3 -c "import sys; sys.path.insert(0,'training/daisy-smollm2'); from train_text import load_records; from pathlib import Path; rows, digest = load_records(Path('training/daisy-corpus/datasets/language-model-corpus.jsonl')); print(len(rows), digest)"
```

A future training launch, only after a separate gate authorization names this dataset, would be:

```
DAISY_LM_TRAIN_FILE=training/daisy-corpus/datasets/language-model-corpus.jsonl python3 training/daisy-smollm2/train_text.py
```

That command is not authorized today. Running it now stops at the existing gate.

SHA-256 of every file in `training/daisy-corpus/` except the rollup itself is `manifests/sha256-manifest.json`, written after this report.

