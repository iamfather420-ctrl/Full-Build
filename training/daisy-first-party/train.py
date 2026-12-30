#!/usr/bin/env python3
"""First-party training entry points.

Synthetic smoke training is allowed. Real vocabulary building and real corpus
training stay blocked until the owner authorization gate passes.
"""
from __future__ import annotations

import json
from pathlib import Path

from corpus import admitted_source_ids, load_source_for_training
from gate import AuthorizationBlocked, corpus_authorization_block, require_corpus_authorization
from model import Adam, ModelConfig, TinyDecoderLM
from tokenizer import ByteBPETokenizer

MANIFEST_PATH = Path(__file__).resolve().parent / "manifest.json"
PROPRIETARY_FROM_SCRATCH_DAISY = True


def write_manifest(extra: dict | None = None) -> dict:
    payload = {
        "training_line": "daisy-first-party-from-scratch",
        "proprietary_from_scratch_daisy": True,
        "third_party_training_code": False,
        "status": "STACK_SCAFFOLDED_TRAINING_BLOCKED",
        "trust_root": "training/daisy-smollm2/trust-root",
        "documentId": "daisy-first-party-language-model",
    }
    if extra:
        payload.update(extra)
    MANIFEST_PATH.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    return payload


def train_vocab_on_corpus(vocab_size: int = 512) -> ByteBPETokenizer:
    source_ids = admitted_source_ids()
    import hashlib
    source_sha256 = hashlib.sha256(",".join(source_ids).encode("utf-8")).hexdigest()
    require_corpus_authorization(source_sha256=source_sha256)
    chunks = []
    for source_id in source_ids:
        loaded = load_source_for_training(source_id)
        chunks.append(loaded["derivedBytes"])
    return ByteBPETokenizer.train(b"".join(chunks), vocab_size)


def train_model_on_corpus(steps: int = 1) -> None:
    del steps
    source_ids = admitted_source_ids()
    import hashlib
    source_sha256 = hashlib.sha256(",".join(source_ids).encode("utf-8")).hexdigest()
    require_corpus_authorization(source_sha256=source_sha256)
    raise AuthorizationBlocked("BLOCKED: corpus training is not started by this scaffolding stage.")


def smoke_train_synthetic(steps: int = 40) -> dict:
    text = b"daisy first party smoke text. " * 8
    tokenizer = ByteBPETokenizer.train(text, vocab_size=280)
    encoded = tokenizer.encode(text)
    if tokenizer.decode(encoded) != text:
        raise RuntimeError("synthetic tokenizer round-trip failed")
    config = ModelConfig(vocab_size=280, seq_len=8, d_model=8, n_heads=2, n_layers=1, d_ff=16, seed=7)
    model = TinyDecoderLM(config)
    optimizer = Adam(model, lr=0.08)
    window = encoded[: config.seq_len + 1]
    tokens = window[:-1]
    targets = window[1:]
    losses = []
    for _ in range(steps):
        model.zero_grad()
        loss = model.loss_and_backward(tokens, targets)
        optimizer.step()
        losses.append(loss)
    manifest = write_manifest({
        "status": "SYNTHETIC_SMOKE_COMPLETED",
        "smoke_steps": steps,
        "smoke_loss_start": losses[0],
        "smoke_loss_end": losses[-1],
        "parameter_count": model.parameter_count(),
        "corpus_training": "BLOCKED",
        "corpus_authorization": corpus_authorization_block(
            source_sha256="0" * 64,
        ),
    })
    return {"losses": losses, "manifest": manifest}


if __name__ == "__main__":
    result = smoke_train_synthetic()
    print(json.dumps({
        "loss_start": result["losses"][0],
        "loss_end": result["losses"][-1],
        "proprietary_from_scratch_daisy": result["manifest"]["proprietary_from_scratch_daisy"],
        "corpus_training": result["manifest"]["corpus_training"],
    }, indent=2))
