#!/usr/bin/env python3
"""Local plain-text causal-LM fine-tuning runner for Daisy."""
from __future__ import annotations
import hashlib, json, os, re, shutil, subprocess, sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))
from training_gate import bind_training_optimizer, block_reason_for_gate, fresh_step_authorization, install_trainer_step_boundary

DEFAULT_MODEL = "HuggingFaceTB/SmolLM2-135M-Instruct"
DEFAULT_REVISION = "eba0825ddc7730d24a88685a6c0a078cf919b383"
RIGHTS_PHRASE = "books in this collection are in the public domain and are free to use and reuse"
# Title-level evidence must appear in the record. LOC stays unchanged.
# Gutenberg and VOA are accepted only with their own observed wording.
RIGHTS_EVIDENCE = {
    "PUBLIC_DOMAIN_DECLARED_BY_LIBRARY_OF_CONGRESS": RIGHTS_PHRASE,
    "PUBLIC_DOMAIN_USA_PROJECT_GUTENBERG": "public domain in the usa",
    "PUBLIC_DOMAIN_US_VOA_LEARNING_ENGLISH": "learning english texts, mp3s, photos and videos are in the public domain",
}

def file_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1024 * 1024), b""): h.update(block)
    return h.hexdigest()

def load_records(path: Path) -> tuple[list[dict[str, Any]], str]:
    if not path.is_file(): raise RuntimeError(f"BLOCKED: language-model corpus not found: {path}")
    digest = file_sha256(path)
    rows, ids, splits = [], set(), Counter()
    with path.open(encoding="utf-8") as f:
        for line_no, line in enumerate(f, 1):
            if not line.strip(): raise RuntimeError(f"BLOCKED: blank JSONL line {line_no}")
            row = json.loads(line)
            required = {"schema","recordId","split","sourceId","sourceTitle","author","publicationYear","sourceUrl","sourceSha256","textSha256","text","rightsEvidence","rightsEvidenceUrl","licenseStatus","trainingEligible"}
            if not isinstance(row, dict) or set(row) != required: raise RuntimeError(f"BLOCKED: schema mismatch line {line_no}")
            if row["schema"] != "daisy-plain-text-lm-record/v1": raise RuntimeError(f"BLOCKED: unsupported record schema line {line_no}")
            if not isinstance(row["recordId"], str) or not row["recordId"] or row["recordId"] in ids: raise RuntimeError(f"BLOCKED: duplicate/empty recordId line {line_no}")
            ids.add(row["recordId"])
            if row["split"] not in {"train","validation","test"}: raise RuntimeError(f"BLOCKED: invalid split line {line_no}")
            expected_rights = RIGHTS_EVIDENCE.get(row["licenseStatus"])
            if expected_rights is None or row["trainingEligible"] is not True: raise RuntimeError(f"BLOCKED: source is not training eligible line {line_no}")
            if not isinstance(row["rightsEvidence"], str) or expected_rights not in row["rightsEvidence"].lower(): raise RuntimeError(f"BLOCKED: missing explicit public-domain evidence line {line_no}")
            if not re.fullmatch(r"[a-fA-F0-9]{64}", str(row["sourceSha256"])): raise RuntimeError(f"BLOCKED: invalid source hash line {line_no}")
            if not re.fullmatch(r"[a-fA-F0-9]{64}", str(row["textSha256"])): raise RuntimeError(f"BLOCKED: invalid text hash line {line_no}")
            if not isinstance(row["text"], str) or not row["text"].strip(): raise RuntimeError(f"BLOCKED: empty text line {line_no}")
            if hashlib.sha256(row["text"].encode("utf-8")).hexdigest() != row["textSha256"].lower(): raise RuntimeError(f"BLOCKED: text hash mismatch line {line_no}")
            rows.append(row); splits[row["split"]] += 1
    if not rows or not splits["train"] or not splits["validation"]: raise RuntimeError("BLOCKED: train and validation splits must both be non-empty")
    train_sources = {r["sourceId"] for r in rows if r["split"] == "train"}
    val_sources = {r["sourceId"] for r in rows if r["split"] == "validation"}
    test_sources = {r["sourceId"] for r in rows if r["split"] == "test"}
    if train_sources & val_sources or train_sources & test_sources or val_sources & test_sources:
        raise RuntimeError("BLOCKED: source leakage between train, validation, and test splits")
    return rows, digest

def latest_resume_checkpoint(output_dir: Path) -> Path | None:
    state_dir = output_dir / "trainer-state"
    if not state_dir.is_dir():
        return None
    found: list[tuple[int, Path]] = []
    for path in state_dir.glob("checkpoint-*"):
        if not (path / "trainer_state.json").is_file():
            continue
        suffix = path.name.removeprefix("checkpoint-")
        found.append((int(suffix) if suffix.isdigit() else -1, path))
    if not found:
        return None
    found.sort(key=lambda item: item[0])
    return found[-1][1]

def resolve_training_output(output_dir: Path, resume: bool, dataset_hash: str) -> dict[str, Any]:
    """Decide whether this process may create, resume, or must stop. Never deletes weights."""
    if not output_dir.exists():
        return {"action": "create", "resume_from": None}
    manifest_path = output_dir / "run-manifest.json"
    if manifest_path.is_file():
        try:
            payload = json.loads(manifest_path.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            return {"action": "blocked", "reason": "existing run manifest is malformed"}
        if not isinstance(payload, dict):
            return {"action": "blocked", "reason": "existing run manifest is malformed"}
        if payload.get("status") == "TRAINING_COMPLETED":
            if payload.get("dataset_sha256") != dataset_hash:
                return {"action": "blocked", "reason": "completed run used a different dataset"}
            return {"action": "already-complete", "resume_from": None, "manifest": payload}
    checkpoint = latest_resume_checkpoint(output_dir)
    if resume and checkpoint is not None:
        return {"action": "resume", "resume_from": checkpoint}
    return {"action": "blocked", "reason": "output directory already exists without a resumable checkpoint"}

def directory_inventory(root: Path) -> list[dict[str, Any]]:
    if not root.exists():
        return []
    files = sorted(path for path in root.rglob("*") if path.is_file())
    return [{"path": str(path.relative_to(root)), "bytes": path.stat().st_size, "sha256": file_sha256(path)} for path in files]

def publish_snapshot(output_dir: Path) -> str | None:
    """Copy a checkpoint to a Kaggle dataset when the owner configured one. None means no upload was requested."""
    slug = os.environ.get("DAISY_KAGGLE_DATASET", "").strip()
    if not slug:
        return None
    if not re.fullmatch(r"[A-Za-z0-9_-]+/[A-Za-z0-9_-]+", slug):
        return "Kaggle dataset slug is invalid."
    if not os.environ.get("KAGGLE_USERNAME") or not os.environ.get("KAGGLE_KEY"):
        return "Kaggle credentials are unavailable."
    if not shutil.which("kaggle"):
        return "Kaggle CLI is unavailable."
    metadata = output_dir / "dataset-metadata.json"
    if not metadata.is_file():
        metadata.write_text(json.dumps({
            "title": "Daisy open language training artifacts",
            "id": slug,
            "licenses": [{"name": "other"}],
        }, indent=2) + "\n", encoding="utf-8")
    version = subprocess.run(["kaggle", "datasets", "version", "-p", str(output_dir), "-m", "Daisy training checkpoint", "--dir-mode", "zip"], capture_output=True, text=True)
    if version.returncode == 0:
        return None
    created = subprocess.run(["kaggle", "datasets", "create", "-p", str(output_dir), "--dir-mode", "zip"], capture_output=True, text=True)
    if created.returncode != 0:
        detail = (created.stderr or created.stdout or version.stderr or "Kaggle dataset upload failed.").strip()
        return detail
    return None

def main() -> int:
    gate_path = Path(os.environ.get(
        "DAISY_LEARNING_GATE",
        "sources/loc-english-grammar-source-collection/manifests/learning-engine-gate-2026-11-27.json",
    ))
    data_path = Path(os.environ.get("DAISY_LM_TRAIN_FILE", "artifacts/training/loc-english/language-model-corpus.jsonl"))
    gate_block = block_reason_for_gate(gate_path, dataset_path=data_path)
    if gate_block:
        print(f"BLOCKED: {gate_block}", file=sys.stderr)
        return 2
    output_dir = Path(os.environ.get("DAISY_OUTPUT_DIR", "artifacts/daisy-smollm2-loc-grammar"))
    model_id = os.environ.get("DAISY_MODEL_ID", DEFAULT_MODEL)
    revision = os.environ.get("DAISY_MODEL_REVISION", DEFAULT_REVISION)
    if not re.fullmatch(r"[a-fA-F0-9]{40}", revision):
        print("BLOCKED: model revision must be an immutable 40-character commit SHA", file=sys.stderr); return 2
    try: records, dataset_hash = load_records(data_path)
    except Exception as exc:
        print(str(exc), file=sys.stderr); return 2

    require_cuda = os.environ.get("DAISY_REQUIRE_CUDA", "false").lower()
    if require_cuda not in {"true","false"}:
        print("BLOCKED: DAISY_REQUIRE_CUDA must be true or false", file=sys.stderr); return 2
    try:
        import torch
        from datasets import Dataset
        from transformers import AutoModelForCausalLM, AutoTokenizer, DataCollatorForLanguageModeling, Trainer, TrainingArguments
    except ImportError as exc:
        print(f"BLOCKED: training dependencies unavailable: {exc}", file=sys.stderr); return 2
    if require_cuda == "true" and not torch.cuda.is_available():
        print("BLOCKED: CUDA required but unavailable", file=sys.stderr); return 2
    device = torch.cuda.get_device_name(0) if torch.cuda.is_available() else "CPU"
    max_length = int(os.environ.get("DAISY_MAX_LENGTH", "512"))
    epochs = float(os.environ.get("DAISY_EPOCHS", "3"))
    batch_size = int(os.environ.get("DAISY_BATCH_SIZE", "1"))
    learning_rate = float(os.environ.get("DAISY_LEARNING_RATE", "0.00002"))
    save_steps = int(os.environ.get("DAISY_SAVE_STEPS", "100"))
    resume_flag = os.environ.get("DAISY_RESUME", "true").lower()
    if resume_flag not in {"true", "false"} or save_steps < 1 or batch_size < 1:
        print("BLOCKED: DAISY_RESUME, DAISY_SAVE_STEPS, or DAISY_BATCH_SIZE is invalid", file=sys.stderr)
        return 2
    decision = resolve_training_output(output_dir, resume_flag == "true", dataset_hash)
    if decision["action"] == "blocked":
        print(f"BLOCKED: {decision['reason']}: {output_dir}", file=sys.stderr)
        return 2
    if decision["action"] == "already-complete":
        print(json.dumps({"status": "ALREADY_COMPLETE", "thisProcessTrained": False, "output_dir": str(output_dir), "dataset_sha256": dataset_hash, "activation_authorized": False}, indent=2))
        return 0
    output_dir.mkdir(parents=True, exist_ok=True)
    (output_dir / "logs").mkdir(exist_ok=True)
    authorization_receipt = {
        "verifiedAt": datetime.now(timezone.utc).isoformat(),
        "gatePath": str(gate_path),
        "gateSha256": file_sha256(gate_path) if gate_path.is_file() else None,
        "datasetPath": str(data_path),
        "datasetSha256": dataset_hash,
        "action": decision["action"],
        "resumeFrom": None if decision["resume_from"] is None else str(decision["resume_from"]),
        "trainingStarted": False,
    }
    (output_dir / "authorization-receipt.json").write_text(json.dumps(authorization_receipt, indent=2) + "\n", encoding="utf-8")

    tokenizer_source = os.environ.get("DAISY_MODEL_DIR", "").strip() or model_id
    tokenizer_kwargs = {"revision": revision}
    model_kwargs = {"revision": revision}
    if os.environ.get("DAISY_MODEL_DIR", "").strip():
        tokenizer_kwargs = {"local_files_only": True}
        model_kwargs = {"local_files_only": True}
    tokenizer = AutoTokenizer.from_pretrained(tokenizer_source, **tokenizer_kwargs)
    if tokenizer.pad_token is None: tokenizer.pad_token = tokenizer.eos_token
    tokenizer.padding_side = "right"
    train_texts = [r["text"] for r in records if r["split"] == "train"]
    val_texts = [r["text"] for r in records if r["split"] == "validation"]
    def tokenize(batch): return tokenizer(batch["text"], truncation=True, max_length=max_length)
    train_ds = Dataset.from_dict({"text": train_texts}).map(tokenize, batched=True, remove_columns=["text"])
    val_ds = Dataset.from_dict({"text": val_texts}).map(tokenize, batched=True, remove_columns=["text"])
    model = AutoModelForCausalLM.from_pretrained(tokenizer_source, **model_kwargs)
    model.config.use_cache = False
    argument_values = dict(
        output_dir=str(output_dir / "trainer-state"), num_train_epochs=epochs,
        per_device_train_batch_size=batch_size, per_device_eval_batch_size=batch_size,
        learning_rate=learning_rate, weight_decay=0.01, evaluation_strategy="steps",
        eval_steps=save_steps, save_strategy="steps", save_steps=save_steps, save_total_limit=2,
        logging_strategy="steps", logging_steps=min(10, save_steps), logging_dir=str(output_dir / "logs"),
        load_best_model_at_end=True, metric_for_best_model="eval_loss", greater_is_better=False,
        fp16=bool(torch.cuda.is_available()), report_to=[], seed=420, data_seed=420,
        dataloader_num_workers=0,
    )
    import inspect
    signature = inspect.signature(TrainingArguments.__init__).parameters
    if "evaluation_strategy" not in signature and "eval_strategy" in signature and "evaluation_strategy" in argument_values:
        argument_values["eval_strategy"] = argument_values.pop("evaluation_strategy")
    argument_values = {key: value for key, value in argument_values.items() if key in signature}
    args = TrainingArguments(**argument_values)
    trainer_kwargs = {
        "model": model, "args": args, "train_dataset": train_ds, "eval_dataset": val_ds,
        "data_collator": DataCollatorForLanguageModeling(tokenizer=tokenizer, mlm=False),
    }
    trainer_signature = inspect.signature(Trainer.__init__).parameters
    if "tokenizer" in trainer_signature:
        trainer_kwargs["tokenizer"] = tokenizer
    elif "processing_class" in trainer_signature:
        trainer_kwargs["processing_class"] = tokenizer
    trainer = Trainer(**trainer_kwargs)
    if os.environ.get("DAISY_KAGGLE_DATASET", "").strip():
        from transformers import TrainerCallback

        class PublishCheckpoint(TrainerCallback):
            def on_save(self, args, state, control, **kwargs):
                reason = publish_snapshot(output_dir)
                if reason and os.environ.get("DAISY_REQUIRE_PERSIST", "false").lower() == "true":
                    raise RuntimeError(f"BLOCKED: {reason}")

        trainer.add_callback(PublishCheckpoint())
    install_trainer_step_boundary(trainer, lambda: fresh_step_authorization(gate_path, data_path))
    train_result = trainer.train(resume_from_checkpoint=None if decision["resume_from"] is None else str(decision["resume_from"]))
    metrics = trainer.evaluate()
    checkpoint = output_dir / "checkpoint"
    trainer.save_model(str(checkpoint)); tokenizer.save_pretrained(str(checkpoint))
    manifest = {
        "status":"TRAINING_COMPLETED", "training_mode":"plain_text_causal_language_modeling",
        "training_line":"smollm2-supervised-finetune", "proprietary_from_scratch_daisy":False,
        "model_id":model_id, "model_revision":revision, "model_dir":os.environ.get("DAISY_MODEL_DIR", ""), "dataset_sha256":dataset_hash,
        "record_count":len(records), "train_records":len(train_texts), "validation_records":len(val_texts),
        "max_length":max_length, "epochs":epochs, "batch_size":batch_size, "learning_rate":learning_rate,
        "seed":420, "device":device, "save_steps":save_steps, "resumed_from":authorization_receipt["resumeFrom"],
        "train_metrics":train_result.metrics, "evaluation_metrics":metrics,
        "completed_at":datetime.now(timezone.utc).isoformat(),
        "checkpoint_files":directory_inventory(checkpoint),
        "log_files":directory_inventory(output_dir / "logs"),
        "trainer_state_files":directory_inventory(output_dir / "trainer-state"),
        "gate_sha256":authorization_receipt["gateSha256"],
        "activation_authorized":False
    }
    (output_dir/"run-manifest.json").write_text(json.dumps(manifest,indent=2,sort_keys=True)+"\n",encoding="utf-8")
    upload_reason = publish_snapshot(output_dir)
    if upload_reason and os.environ.get("DAISY_REQUIRE_PERSIST", "false").lower() == "true":
        print(f"BLOCKED: {upload_reason}", file=sys.stderr)
        return 2
    print(json.dumps({"status":manifest["status"],"device":device,"eval_loss":metrics.get("eval_loss"),"dataset_sha256":dataset_hash,"activation_authorized":False,"persisted":upload_reason is None and bool(os.environ.get("DAISY_KAGGLE_DATASET","").strip())},indent=2))
    return 0

def safetensors_header(path: Path) -> dict[str, Any]:
    with path.open("rb") as handle:
        raw_length = handle.read(8)
        if len(raw_length) != 8:
            raise RuntimeError("safetensors header length missing")
        length = int.from_bytes(raw_length, "little")
        if length <= 0 or length > 20_000_000:
            raise RuntimeError("safetensors header length is not plausible")
        header = handle.read(length)
    if len(header) != length:
        raise RuntimeError("safetensors header truncated")
    parsed = json.loads(header)
    if not isinstance(parsed, dict):
        raise RuntimeError("safetensors header is not an object")
    return parsed

def existing_model_dir() -> Path:
    chosen = os.environ.get("DAISY_MODEL_DIR", "/tmp/daisy-ckpt/artifact/checkpoint")
    path = Path(chosen)
    required = ["config.json", "tokenizer.json", "tokenizer_config.json", "model.safetensors"]
    missing = [name for name in required if not (path / name).is_file()]
    if missing:
        raise RuntimeError(f"existing Daisy model files missing in {path}: {missing}")
    return path

def preflight() -> int:
    """Check dataset integrity and the existing model config/tokenizer. Do not train."""
    from training_gate import independent_binding
    data_path = Path(os.environ.get("DAISY_LM_TRAIN_FILE", "training/daisy-corpus/datasets/language-model-corpus.jsonl"))
    before = None
    try:
        model_dir = existing_model_dir()
        before = sorted(path.name for path in model_dir.iterdir())
        binding = independent_binding(data_path)
        if isinstance(binding, str):
            print(f"BLOCKED: {binding}", file=sys.stderr)
            return 2
        records, dataset_hash = load_records(data_path)
        if binding["sourceSha256"] != dataset_hash:
            print("BLOCKED: trainer binding hash does not match load_records", file=sys.stderr)
            return 2
        config = json.loads((model_dir / "config.json").read_text(encoding="utf-8"))
        tokenizer_config = json.loads((model_dir / "tokenizer_config.json").read_text(encoding="utf-8"))
        architectures = config.get("architectures") or []
        if "LlamaForCausalLM" not in architectures:
            print(f"BLOCKED: model is not a causal LM: {architectures}", file=sys.stderr)
            return 2
        vocab_size = config.get("vocab_size")
        max_positions = config.get("max_position_embeddings")
        if not isinstance(vocab_size, int) or not isinstance(max_positions, int):
            print("BLOCKED: model config is missing vocab or context length", file=sys.stderr)
            return 2
        max_length = int(os.environ.get("DAISY_MAX_LENGTH", "512"))
        if max_length > max_positions or max_length > int(tokenizer_config.get("model_max_length") or 0):
            print("BLOCKED: trainer max length exceeds the model or tokenizer context", file=sys.stderr)
            return 2
        from tokenizers import Tokenizer
        tokenizer = Tokenizer.from_file(str(model_dir / "tokenizer.json"))
        tokenizer_vocab = tokenizer.get_vocab_size(with_added_tokens=True)
        if tokenizer_vocab != vocab_size:
            print(f"BLOCKED: tokenizer vocab {tokenizer_vocab} != config vocab {vocab_size}", file=sys.stderr)
            return 2
        header = safetensors_header(model_dir / "model.safetensors")
        weight = header.get("model.embed_tokens.weight")
        if not isinstance(weight, dict) or weight.get("shape") != [vocab_size, config.get("hidden_size")]:
            print("BLOCKED: embedding tensor shape does not match the model config", file=sys.stderr)
            return 2
        encoded = {}
        for split in ("train", "validation", "test"):
            sample = next(record["text"] for record in records if record["split"] == split)
            ids = tokenizer.encode(sample).ids
            if not ids or max(ids) >= vocab_size or min(ids) < 0:
                print(f"BLOCKED: tokenizer produced ids outside the model vocab for {split}", file=sys.stderr)
                return 2
            truncated = tokenizer.encode(sample, add_special_tokens=False).ids[:max_length]
            if not truncated or len(truncated) > max_length:
                print(f"BLOCKED: truncation check failed for {split}", file=sys.stderr)
                return 2
            encoded[split] = {"tokens": len(ids), "truncated": len(truncated)}
        probe = tokenizer.encode("The noun is the name of a thing.").ids
        if len(probe) >= max_length:
            print("BLOCKED: tokenizer truncation swallowed a short probe sentence", file=sys.stderr)
            return 2
        after = sorted(path.name for path in model_dir.iterdir())
        if before != after:
            print("BLOCKED: preflight changed the existing model directory", file=sys.stderr)
            return 2
        receipt = {
            "status": "PREFLIGHT_PASSED",
            "trainingStarted": False,
            "checkpointWritten": False,
            "datasetSha256": dataset_hash,
            "documentId": binding["documentId"],
            "records": len(records),
            "modelDir": str(model_dir),
            "modelType": config.get("model_type"),
            "architectures": architectures,
            "vocabSize": vocab_size,
            "hiddenSize": config.get("hidden_size"),
            "maxPositionEmbeddings": max_positions,
            "tokenizerClass": tokenizer_config.get("tokenizer_class"),
            "tokenizerTruncation": None if tokenizer.truncation is None else tokenizer.truncation.get("max_length"),
            "shortProbeTokens": len(probe),
            "trainerMaxLength": max_length,
            "encodedSamples": encoded,
            "checkedAt": datetime.now(timezone.utc).isoformat(),
        }
        receipt_path = Path("training/daisy-corpus/manifests/preflight-receipt.json")
        if receipt_path.parent.is_dir():
            receipt_path.write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
        print(json.dumps(receipt, indent=2))
        return 0
    except Exception as exc:
        print(f"BLOCKED: {exc}", file=sys.stderr)
        return 2

if __name__ == "__main__":
    if "--preflight" in sys.argv:
        raise SystemExit(preflight())
    raise SystemExit(main())
