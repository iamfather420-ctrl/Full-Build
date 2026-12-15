# Daisy Open Language Corpus

This directory is the source-controlled acquisition record for Daisy's language-learning corpus. The seven approved Project Gutenberg grammars and three VOA Learning English lessons have been downloaded, hashed, and segmented. Model weights have not been trained from this corpus.

## Acquisition principles

1. Prefer U.S. federal-government works created by government employees in the course of official duties, explicitly public-domain collections, and openly licensed educational works.
2. Verify rights at the work or document level. A site's general openness, free access, or a dataset's umbrella license is not enough.
3. Exclude embedded third-party material unless its rights are independently verified (for example, wire-service photographs, articles, illustrations, or audio).
4. Preserve the original source, retrieval date, exact license statement, author/publisher, publication date, URL, and SHA-256 for every acquired document.
5. Keep raw source text separate from derived instruction examples. A public-domain book is source material, not automatically a conversational training record.
6. Derived question/answer or dialogue examples require evidence references to exact source passages and human review before they can enter the supervised fine-tuning corpus.
7. Exclude non-commercial-only, no-derivatives, unclear, disputed, or missing licenses from commercial model training unless separately cleared.
8. Never use the formal 120-case verification corpus, synthetic MLP samples, or generated examples as a substitute for source material.

## Initial source registry

See [sources.json](./sources.json). Entries are acquisition candidates, not claims that the contents have been downloaded or approved in bulk. The registry intentionally distinguishes source-level guidance from per-document approval.

Priority order:

- VOA Learning English: its own Learning English texts/audio are public domain with attribution; exclude AP, Reuters, AFP, and other third-party content.
- U.S. Foreign Service Institute language courses: government-produced course materials; verify each file and any third-party components.
- Project Gutenberg: individual works marked public domain in the United States; retain title-level rights metadata and exclude works with uncertain territorial status.
- OpenStax and LibreTexts: admit only individual textbooks/sections whose displayed license explicitly permits adaptation and commercial use (for example CC BY or CC BY-SA); preserve attribution and share-alike obligations.
- PleIAs Common Corpus / English-PD: optional source-discovery pools only. Inspect document-level provenance and license metadata before admission; do not accept an aggregate dataset label as blanket clearance.

## Intended pipeline

`sources.json` → source acquisition → immutable raw archive → text extraction/OCR → document-level rights review → deduplication/quality screening → language-skill segmentation → evidence-linked human-reviewed instruction examples → split assignment → existing Daisy trainer validation.

Recommended skill tags: vocabulary, morphology, syntax, grammar, punctuation, reading-comprehension, writing, composition, semantics, pragmatics, discourse, phonetics, multilingual-comparison, translation, and language-teaching.

## Data boundaries

- Raw public-domain files acquired by this batch are committed with their SHA-256 manifests. Do not commit copyrighted text, unclear-rights text, or a later bulk download that has not passed the same document-level review.
- A source family is not blanket-approved because one of its documents was downloaded.
- A derived example is not training-eligible until its evidence references resolve and a reviewer approves its content and split.
- Keep train and validation sources disjoint where practical; do not split near-duplicate passages across them.

## Next execution gate

`python3 training/daisy-corpus/validate_sources.py` checks the registry and does not grant blanket clearance. `python3 training/daisy-corpus/validate_corpus.py` loads the built JSONL through the existing trainer loader and does not start training. `python3 training/daisy-smollm2/train_text.py` remains blocked by the Library of Congress learning gate until that gate is separately authorized for this dataset. Do not point the trainer at this corpus and describe the refusal as a completed training run.

## Acquired book set

Seven Project Gutenberg titles were acquired. PG-37134, The Elements of Style, was excluded and was not downloaded. Counts, hashes, and the trainer command are in [reports/ACQUISITION_REPORT.md](./reports/ACQUISITION_REPORT.md).

| Work | Status |
|---|---|
| [An English Grammar](https://www.gutenberg.org/ebooks/14006) — Baskervill & Sewell | downloaded; USA public-domain RDF checked |
| [The Grammar of English Grammars](https://www.gutenberg.org/ebooks/11615) — Goold Brown | downloaded; USA public-domain RDF checked |
| [English Grammar in Familiar Lectures](https://www.gutenberg.org/ebooks/14070) — Samuel Kirkham | downloaded; USA public-domain RDF checked |
| [Practical Grammar and Composition](https://www.gutenberg.org/ebooks/22577) — Thomas Wood | downloaded; USA public-domain RDF checked; imprint year not printed |
| [Higher Lessons in English](https://www.gutenberg.org/ebooks/7188) — Reed & Kellogg | downloaded; USA public-domain RDF checked |
| [A Grammar of the English Tongue](https://www.gutenberg.org/ebooks/15097) — Samuel Johnson | downloaded; USA public-domain RDF checked |
| [Word Study and English Grammar](https://www.gutenberg.org/ebooks/30036) — Frederick W. Hamilton | downloaded; USA public-domain RDF checked |
| [The Elements of Style](https://www.gutenberg.org/ebooks/37134) — William Strunk | excluded by corpus policy; not downloaded |

The machine-readable work records, source IDs, and acquisition states are in `sources.json`. Project Gutenberg remains `DOCUMENT_LEVEL_REVIEW_REQUIRED`. Downloading these seven titles did not grant a blanket clearance for other Gutenberg works.
