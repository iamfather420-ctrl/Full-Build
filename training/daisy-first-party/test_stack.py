#!/usr/bin/env python3
"""First-party stack tests. Synthetic text only; no corpus training."""
from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from corpus import CorpusLoadBlocked, describe_admitted_source, load_source_for_training, reject_unadmitted
from gate import AuthorizationBlocked, corpus_authorization_block, trust_root_empty
from model import Adam, ModelConfig, TinyDecoderLM
from tokenizer import ByteBPETokenizer
from train import smoke_train_synthetic, train_model_on_corpus, train_vocab_on_corpus, write_manifest
from provenance import AdmissionBlocked


SYNTHETIC = b"solvex daisy tokenizer smoke 0123456789"


class TokenizerTests(unittest.TestCase):
    def test_round_trip_arbitrary_bytes(self) -> None:
        tokenizer = ByteBPETokenizer.train(SYNTHETIC * 4, vocab_size=280)
        samples = [
            b"",
            b"hello",
            bytes(range(256)),
            b"\x00\xff\xfe\x80 solvex",
            SYNTHETIC,
        ]
        for sample in samples:
            encoded = tokenizer.encode(sample)
            self.assertEqual(tokenizer.decode(encoded), sample)

    def test_save_load_round_trip(self) -> None:
        tokenizer = ByteBPETokenizer.train(SYNTHETIC * 3, vocab_size=272)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "tokenizer.solvex-bpe.json"
            tokenizer.save(path)
            loaded = ByteBPETokenizer.load(path)
        payload = b"tokenizer save load"
        self.assertEqual(loaded.decode(loaded.encode(payload)), payload)
        self.assertEqual(loaded.merges, tokenizer.merges)

    def test_training_is_deterministic(self) -> None:
        first = ByteBPETokenizer.train(SYNTHETIC * 5, vocab_size=276)
        second = ByteBPETokenizer.train(SYNTHETIC * 5, vocab_size=276)
        self.assertEqual(first.merges, second.merges)
        self.assertEqual(first.encode(SYNTHETIC), second.encode(SYNTHETIC))


class GateAndLoaderTests(unittest.TestCase):
    def test_empty_trust_root_blocks_without_signature(self) -> None:
        self.assertTrue(trust_root_empty())
        reason = corpus_authorization_block(source_sha256="a" * 64)
        self.assertIsNotNone(reason)
        self.assertIn("Trusted verification key is unavailable", reason or "")
        with self.assertRaises(AuthorizationBlocked):
            train_vocab_on_corpus()
        with self.assertRaises(AuthorizationBlocked):
            train_model_on_corpus()

    def test_loader_rejects_unadmitted_sources(self) -> None:
        for source_id in ("PG-37134", "VOA-LE-3966541", "UNKNOWN-SOURCE", "PG-99999"):
            with self.assertRaises((AdmissionBlocked, CorpusLoadBlocked)):
                reject_unadmitted(source_id)
            with self.assertRaises((AdmissionBlocked, CorpusLoadBlocked)):
                describe_admitted_source(source_id)

    def test_admitted_source_keeps_original_and_derived_separate(self) -> None:
        record = describe_admitted_source("PG-14006")
        self.assertEqual(record["original"]["marker"], "ORIGINAL_RETRIEVAL")
        self.assertTrue(record["derived"]["derivedFromOriginal"])
        self.assertNotEqual(record["original"]["sha256"], record["derived"]["sha256"])

    def test_corpus_byte_load_stays_blocked(self) -> None:
        with self.assertRaises(AuthorizationBlocked):
            load_source_for_training("SOLVEX-DOC-DOCS-VERIFIED-COMPLETION-STATUS-MD")


class ModelTests(unittest.TestCase):
    def test_gradient_check_on_tiny_model(self) -> None:
        config = ModelConfig(vocab_size=12, seq_len=4, d_model=4, n_heads=2, n_layers=1, d_ff=8, seed=3)
        model = TinyDecoderLM(config)
        tokens = [1, 2, 3, 4]
        targets = [2, 3, 4, 5]
        model.zero_grad()
        model.loss_and_backward(tokens, targets)
        analytic = model.grads["head"][0][1]
        eps = 1e-4
        original = model.params["head"][0][1]
        model.params["head"][0][1] = original + eps
        model.zero_grad()
        plus = model.loss_and_backward(tokens, targets)
        model.params["head"][0][1] = original - eps
        model.zero_grad()
        minus = model.loss_and_backward(tokens, targets)
        model.params["head"][0][1] = original
        numeric = (plus - minus) / (2 * eps)
        self.assertLess(abs(analytic - numeric), 2e-2)

    def test_loss_decreases_on_synthetic_data(self) -> None:
        result = smoke_train_synthetic(steps=30)
        self.assertLess(result["losses"][-1], result["losses"][0])
        self.assertTrue(result["manifest"]["proprietary_from_scratch_daisy"])

    def test_manifest_records_proprietary_from_scratch(self) -> None:
        manifest = write_manifest()
        self.assertIs(manifest["proprietary_from_scratch_daisy"], True)
        on_disk = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))
        self.assertIs(on_disk["proprietary_from_scratch_daisy"], True)


if __name__ == "__main__":
    unittest.main()
