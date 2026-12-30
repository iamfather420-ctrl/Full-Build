# SOLVEX-BPE-V1 tokenizer format

This is the first-party Daisy tokenizer format. It is not a third-party vocabulary file.

## File

UTF-8 JSON with these fields:

| Field | Meaning |
|---|---|
| `format` | Exactly `SOLVEX-BPE-V1` |
| `version` | Integer `1` |
| `baseVocabSize` | Exactly `256`. Token ids `0..255` are the raw bytes. |
| `vocabSize` | `256 + number of merges` |
| `merges` | Ordered list of `[leftId, rightId]` pairs. Merge `i` creates token id `256 + i`. |

## Training

Merges are chosen by highest pair frequency. Ties break by smaller left id, then smaller right id. The same input bytes and target `vocabSize` always produce the same merge table.

## Encode and decode

Encoding starts from raw bytes and repeatedly applies the lowest-rank available merge. Decoding concatenates the byte strings stored for each token id. `decode(encode(data)) == data` for every byte string, including empty input and non-UTF-8 bytes.

## What this format is not

It is not a Hugging Face tokenizer, SentencePiece model, or any other vendored vocabulary.
