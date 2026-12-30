# Daisy first-party model stack

This directory is the from-scratch Daisy language-model stack. It is proprietary and first-party. It does not vendor nanochat, llm.c, nanoGPT, SentencePiece, Hugging Face tokenizers, or other third-party training code.

`manifest.json` records `proprietary_from_scratch_daisy: true`.

## What is here

- `tokenizer.py` — byte-level BPE, SOLVEX-BPE-V1 save/load, exact byte round-trip
- `model.py` — tiny decoder-only transformer, in-house backward pass, Adam
- `corpus.py` — loader that admits only sources accepted by `training/daisy-corpus/validate_sources.py` and the provenance records
- `gate.py` — fail-closed Ed25519 authorization using the existing verifier and empty trust root
- `train.py` — synthetic smoke training; real corpus vocab and training stay blocked

## Authorization

The trust root at `training/daisy-smollm2/trust-root/` is empty. Real vocabulary building and real corpus training fail closed until the owner installs a public key and signs an authorization. See [docs/training/DAISY_FIRST_PARTY_TRAINING_SIGNING.md](../../docs/training/DAISY_FIRST_PARTY_TRAINING_SIGNING.md).

Tests and the smoke run use synthetic, non-corpus text only.

## Commands

```bash
python training/daisy-first-party/test_stack.py
python training/daisy-first-party/train.py
```
