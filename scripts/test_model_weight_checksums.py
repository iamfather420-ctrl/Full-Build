#!/usr/bin/env python3
"""Regression tests for interim model weight checksum pinning."""
from __future__ import annotations

import hashlib
import json
import tempfile
import unittest
from pathlib import Path

import verify_model_weights as weights

REPO_ROOT = Path(__file__).resolve().parents[1]


class ModelWeightChecksumTests(unittest.TestCase):
    def test_manifest_pins_running_model_ids_and_revisions(self) -> None:
        manifest = json.loads((REPO_ROOT / "config/model-weight-manifest.json").read_text(encoding="utf8"))
        self.assertEqual(manifest["supertonic"]["modelId"], "Supertone/supertonic-3")
        self.assertEqual(manifest["supertonic"]["revision"], "724fb5abbf5502583fb520898d45929e62f02c0b")
        self.assertEqual(manifest["smollm2"]["modelId"], "HuggingFaceTB/SmolLM2-135M-Instruct")
        self.assertEqual(manifest["smollm2"]["trainingRevision"], "eba0825ddc7730d24a88685a6c0a078cf919b383")
        self.assertEqual(manifest["smollm2"]["ggufSha256"], "d158c64ff056f3c76fbbc6f4824c53e5ffd5de94931f71db5a418cb1df9e50fd")

    def test_matching_files_pass_and_mismatch_fails_closed(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            payload = b"solvex-weight-fixture"
            digest = hashlib.sha256(payload).hexdigest()
            target = root / "onnx" / "vocoder.onnx"
            target.parent.mkdir(parents=True)
            target.write_bytes(payload)
            weights.verify_files(root, {"onnx/vocoder.onnx": digest})
            target.write_bytes(b"tampered")
            with self.assertRaisesRegex(RuntimeError, "SHA-256 mismatch"):
                weights.verify_files(root, {"onnx/vocoder.onnx": digest})

    def test_missing_file_fails_closed(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaisesRegex(RuntimeError, "missing"):
                weights.verify_files(Path(tmp), {"onnx/vocoder.onnx": "ab" * 32})

    def test_voice_worker_verifies_supertonic_weights_before_ready(self) -> None:
        source = (REPO_ROOT / "scripts/daisy_canonical_voice_worker.py").read_text(encoding="utf8")
        self.assertIn("verify_supertonic_weights", source)
        synth = (REPO_ROOT / "scripts/daisy_canonical_voice_synthesize.py").read_text(encoding="utf8")
        self.assertIn("verify_supertonic_weights", synth)

    def test_smollm2_trainers_keep_pinned_revision_and_verify_snapshot_hashes(self) -> None:
        train = (REPO_ROOT / "training/daisy-smollm2/train.py").read_text(encoding="utf8")
        train_text = (REPO_ROOT / "training/daisy-smollm2/train_text.py").read_text(encoding="utf8")
        self.assertIn('DEFAULT_MODEL_REVISION = "eba0825ddc7730d24a88685a6c0a078cf919b383"', train)
        self.assertIn('DEFAULT_REVISION = "eba0825ddc7730d24a88685a6c0a078cf919b383"', train_text)
        self.assertIn("verify_smollm2_snapshot", train)
        self.assertIn("verify_smollm2_snapshot", train_text)

    def test_gguf_fetch_still_requires_pinned_sha256(self) -> None:
        source = (REPO_ROOT / "scripts/fetch_daisy_model_release.py").read_text(encoding="utf8")
        self.assertIn("d158c64ff056f3c76fbbc6f4824c53e5ffd5de94931f71db5a418cb1df9e50fd", source)
        entry = (REPO_ROOT / "render-daisy-entrypoint.sh").read_text(encoding="utf8")
        self.assertIn("DAISY_MODEL_SHA256", entry)


if __name__ == "__main__":
    unittest.main()
