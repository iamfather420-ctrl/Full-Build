# Dataset hash and evaluation splits

No training run was started. No checkpoint was written.

## Hash mismatch

`DAISY_LM_TRAIN_FILE=training/daisy-corpus/datasets/language-model-corpus.jsonl python3 training/daisy-smollm2/train_text.py` hashed the daisy JSONL correctly, then compared that digest to a different file: `artifacts/training/loc-english/language-model-audit.json`. That audit's `datasetSha256` is `875d81ae0769e39d1f657ede98ce3dca390784fbe44caf7399fd6c06ff3fc131`, the Library of Congress corpus. The daisy builder's own manifest already matched the daisy bytes. There was no newline, encoding, or path difference between the daisy file and `corpus-build.json`. The trainer never opened the daisy manifest.

The checker now keeps the Library of Congress path unchanged. For `training/daisy-corpus/datasets/language-model-corpus.jsonl` it reads `training/daisy-corpus/manifests/language-model-audit.json`, recomputes the JSONL SHA-256, and recomputes every declared raw source file. `build_corpus.py` writes that audit from the files. The expected digest is not hardcoded.

Current corpus SHA-256: `6234b8bed7fa032b95dc7abe3bd2e24a6aed02bf201a67a3a022189f049acec3`

The same digest is in `manifests/corpus-build.json` and `manifests/language-model-audit.json`. The audit's `trainingAuthorized` field is false.

## Splits

Documents stay whole. Passages from one source are not mixed across train, validation, and test.

| Split | Segments | Documents |
|---|---:|---|
| train | 1596 | PG-11615 (1305), PG-7188 (196), PG-14006 (94), VOA-LE-3111026 (1) |
| validation | 147 | PG-14070 (121), PG-30036 (25), VOA-LE-3966541 (1) |
| test | 98 | PG-22577 (77), PG-15097 (19), VOA-LE-7165568 (2) |

Validation now has an 1829 lecture grammar, a 1918 word study, and a 2017 VOA teaching page. Test has the 1812 Johnson grammar, Wood's composition book, and a 2023 VOA classroom page. Train keeps the three large systematic grammars plus the short VOA dialogue.

This is still a small corpus. Ten documents total. PG-11615 is 1305 of 1841 segments, about 71% of the corpus and 82% of train. The held-out sets are more diverse than one short book each, but they are not a large evaluation. No extra text was manufactured to pad them.

## Checks that were run

- `python3 training/daisy-corpus/validate_sources.py` — `PASS: 7 source candidates structurally valid; 0 sources granted blanket rights clearance.`
- `python3 training/daisy-corpus/validate_corpus.py` — `PASS: 1841 trainer records from 10 documents; corpus 6234b8bed7fa032b95dc7abe3bd2e24a6aed02bf201a67a3a022189f049acec3`. Splits: 4 train, 3 validation, 3 test documents. Checkpoints written: 0.
- `python3 -m unittest test_training_gate.py` from `training/daisy-smollm2` — 18 tests, OK. The modified-dataset check still returns `Dataset content hash does not match the manifest.` The daisy binding test matches this corpus and still refuses an optimizer step.
- `python3 training/daisy-smollm2/train_text.py --preflight` — `PREFLIGHT_PASSED`. Existing checkpoint `/tmp/daisy-ckpt/artifact/checkpoint`: `LlamaForCausalLM`, vocab 49152, hidden 576, context 8192. Saved tokenizer truncates at 512, which is the trainer max length. A short probe encoded to 9 tokens. Embedding shape matches the config. The model directory was not modified. `trainingStarted` false.
- The training command exited 2 with `BLOCKED: Trusted verification key is unavailable.` That is the Ed25519 gate, after the dataset hash check. No model weights were loaded and no checkpoint was created.

## Launch command

Do not run this until training is explicitly approved and a trusted Ed25519 authorization exists for document `daisy-open-language-corpus`, tenant `iamfather420-ctrl/Full-Build`, and dataset `6234b8bed7fa032b95dc7abe3bd2e24a6aed02bf201a67a3a022189f049acec3`.

```
DAISY_LM_TRAIN_FILE=training/daisy-corpus/datasets/language-model-corpus.jsonl \
DAISY_OUTPUT_DIR=artifacts/daisy-smollm2-open-language \
DAISY_REQUIRE_CUDA=false \
python3 training/daisy-smollm2/train_text.py
```

As of this commit that command stops before training.
