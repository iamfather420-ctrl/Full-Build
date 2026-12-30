#!/usr/bin/env python3
"""First-party byte-level BPE tokenizer for Daisy.

The tokenizer starts from the 256 raw bytes, learns deterministic merges, and
round-trips arbitrary byte strings. The on-disk format is SOLVEX-BPE-V1.
This module uses only the Python standard library.
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Iterable

FORMAT_NAME = "SOLVEX-BPE-V1"
FORMAT_VERSION = 1
BASE_VOCAB_SIZE = 256


class TokenizerError(ValueError):
    pass


def _pair_counts(ids: list[int]) -> dict[tuple[int, int], int]:
    counts: dict[tuple[int, int], int] = {}
    for index in range(len(ids) - 1):
        pair = (ids[index], ids[index + 1])
        counts[pair] = counts.get(pair, 0) + 1
    return counts


def _merge_ids(ids: list[int], pair: tuple[int, int], new_id: int) -> list[int]:
    merged: list[int] = []
    index = 0
    limit = len(ids)
    while index < limit:
        if index < limit - 1 and ids[index] == pair[0] and ids[index + 1] == pair[1]:
            merged.append(new_id)
            index += 2
        else:
            merged.append(ids[index])
            index += 1
    return merged


class ByteBPETokenizer:
    """Byte-level BPE with a documented SOLVEX save/load format."""

    def __init__(self, merges: list[tuple[int, int]] | None = None) -> None:
        self.merges = list(merges or [])
        self._rebuild()

    def _rebuild(self) -> None:
        vocab: dict[int, bytes] = {index: bytes([index]) for index in range(BASE_VOCAB_SIZE)}
        ranks: dict[tuple[int, int], int] = {}
        next_id = BASE_VOCAB_SIZE
        for rank, pair in enumerate(self.merges):
            left, right = pair
            if left not in vocab or right not in vocab:
                raise TokenizerError(f"merge {pair} refers to an unknown token")
            vocab[next_id] = vocab[left] + vocab[right]
            ranks[pair] = rank
            next_id += 1
        self.vocab = vocab
        self.ranks = ranks
        self.vocab_size = next_id

    @classmethod
    def train(cls, data: bytes, vocab_size: int) -> "ByteBPETokenizer":
        if vocab_size < BASE_VOCAB_SIZE:
            raise TokenizerError("vocab_size must be at least 256")
        ids = list(data)
        merges: list[tuple[int, int]] = []
        next_id = BASE_VOCAB_SIZE
        while next_id < vocab_size and len(ids) >= 2:
            counts = _pair_counts(ids)
            if not counts:
                break
            pair = min(counts, key=lambda item: (-counts[item], item[0], item[1]))
            if counts[pair] < 1:
                break
            ids = _merge_ids(ids, pair, next_id)
            merges.append(pair)
            next_id += 1
        return cls(merges)

    def encode(self, data: bytes) -> list[int]:
        ids = list(data)
        while len(ids) >= 2:
            counts = _pair_counts(ids)
            ranked = [(self.ranks[pair], pair) for pair in counts if pair in self.ranks]
            if not ranked:
                break
            _, pair = min(ranked)
            new_id = BASE_VOCAB_SIZE + self.ranks[pair]
            ids = _merge_ids(ids, pair, new_id)
        return ids

    def decode(self, ids: Iterable[int]) -> bytes:
        pieces: list[bytes] = []
        for token in ids:
            piece = self.vocab.get(int(token))
            if piece is None:
                raise TokenizerError(f"unknown token id: {token}")
            pieces.append(piece)
        return b"".join(pieces)

    def save(self, path: Path | str) -> None:
        payload = {
            "format": FORMAT_NAME,
            "version": FORMAT_VERSION,
            "baseVocabSize": BASE_VOCAB_SIZE,
            "vocabSize": self.vocab_size,
            "merges": [[left, right] for left, right in self.merges],
        }
        Path(path).write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")

    @classmethod
    def load(cls, path: Path | str) -> "ByteBPETokenizer":
        payload = json.loads(Path(path).read_text(encoding="utf-8"))
        if payload.get("format") != FORMAT_NAME or payload.get("version") != FORMAT_VERSION:
            raise TokenizerError("unsupported tokenizer format")
        if payload.get("baseVocabSize") != BASE_VOCAB_SIZE:
            raise TokenizerError("base vocabulary must be the 256 raw bytes")
        merges = []
        for item in payload.get("merges") or []:
            if not isinstance(item, list) or len(item) != 2:
                raise TokenizerError("merge record is malformed")
            merges.append((int(item[0]), int(item[1])))
        tokenizer = cls(merges)
        if tokenizer.vocab_size != payload.get("vocabSize"):
            raise TokenizerError("vocabSize does not match the merge table")
        return tokenizer
