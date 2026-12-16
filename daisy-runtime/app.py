#!/usr/bin/env python3
"""Daisy local inference staging server.

Loads the verified SmolLM2 version-12 checkpoint and serves a conversation UI.
This process does not authorize activation, publication, or production deployment.
activation_authorized stays false. The formal brain-activation gate stays inactive.
"""

from __future__ import annotations

import hashlib
import json
import os
import subprocess
import threading
import time
import traceback
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parent
REPO = ROOT.parent
MODEL_ROOT = Path(os.environ.get("DAISY_V12_ROOT", ROOT / "models" / "v12"))
CHECKPOINT = MODEL_ROOT / "checkpoint"
DATA = Path(os.environ.get("DAISY_DATA_DIR", ROOT / "data"))
BRAIN_TS = Path(os.environ.get("DAISY_BRAIN_SCRIPT", REPO / "scripts" / "daisy_brain_topology.ts"))
TSX = Path(os.environ.get("DAISY_TSX", REPO / "node_modules" / ".bin" / "tsx"))
BRAIN_CACHE: dict | None = None


def run_brain(args: list[str], timeout: int = 120) -> dict:
    if not TSX.is_file() or not BRAIN_TS.is_file():
        raise RuntimeError("The Daisy brain topology runner is not installed.")
    env = os.environ.copy()
    env["DAISY_BRAIN_BUBBLE_DIR"] = str(DATA / "brain-bubbles")
    env["DAISY_BRAIN_EXECUTE"] = "1" if args and args[0] == "solve" else "0"
    proc = subprocess.run(
        [str(TSX), str(BRAIN_TS), *args],
        cwd=str(REPO),
        capture_output=True,
        text=True,
        timeout=timeout,
        env=env,
        check=False,
    )
    if proc.returncode != 0:
        detail = (proc.stderr or proc.stdout or "brain command failed").strip()
        raise RuntimeError(detail[-2000:])
    return json.loads(proc.stdout)


def brain_description() -> dict:
    global BRAIN_CACHE
    if BRAIN_CACHE is None:
        BRAIN_CACHE = run_brain(["describe"], timeout=60)
    return BRAIN_CACHE
CONVERSATIONS = DATA / "conversations"
STATIC = ROOT / "static"
PORT = int(os.environ.get("PORT", "8080"))
HOST = os.environ.get("HOST", "0.0.0.0")

MODEL_ID = "daisy-smollm2-v12"
MODEL_VERSION = "12"
RUNTIME_ID = "daisy-local-inference-staging/v1"
MODEL_SHA = "af79d45ead15df9af1a9f2eaf5c207078bc391fc2caa8d6fb93764791a3a7f42"
FOUNDATION_SHA = "f52da6dc4870b76ae372c1a23e2722ba93b3eaf056e0b6d731928fd2f5f4f916"
CONTEXT_LENGTH = 512
DAISY_SYSTEM = (
    "You are Daisy. If asked who you are, say you are Daisy. "
    "Answer directly and concisely. Do not repeat yourself."
)

EXPECTED_SHA256 = {
    "authorization-receipt.json": "dff83b6c6daa6535b91357d987e95b8276c1d46188513dc9d687ede2f20f6cfb",
    "checkpoint/chat_template.jinja": "872be49dbb638044ad01b60388f48d469ff2980e5f0dccdc22ec907db54d0788",
    "checkpoint/config.json": "eb002352eca41399216b8cbf9375bbb10f1d1bc1933e3f5497b1a560ac69fdf6",
    "checkpoint/generation_config.json": "9441f33a5b7c3c0e5ba83e68c14cdf48300d807fd873e0c2c362263eb1c26a3e",
    "checkpoint/model.safetensors": MODEL_SHA,
    "checkpoint/tokenizer.json": "692907bfcf399bc6cbc1b7aa3997b612c1ff407a64b257794fb1ce4111785db3",
    "checkpoint/tokenizer_config.json": "925dd01ba343749cc5ef759efb0922b715ed9e4d772040fa49b3984da1f783c9",
    "checkpoint/training_args.bin": "a6253460550d1ae0795450c0926281764424b91429f8f276d7c7cb6690d9bc12",
    "logs/kaggle-session.log": "e56e4a177d814cba5b669111b2981b99b7a78e7b106a50c8d86984dfffb52665",
    "run-manifest.json": "188a203a2913014e1f266583611e4f35924cc59657889cef27fd6634fd637814",
    "trainer-state/checkpoint-600/trainer_state.json": "173926c8bd55b91e1bca939e85e69f86bc1d80fe8b6d2784d98d3e61365d4ff4",
}

STATE_LOCK = threading.Lock()
GENERATE_LOCK = threading.Lock()
STATE = {
    "status": "starting",
    "ready": False,
    "error": None,
    "device": "cpu",
    "loaded_at": None,
    "hashes": {},
    "identity": {},
}


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def verify_artifacts() -> dict:
    mismatches = []
    hashes = {}
    for rel, expected in EXPECTED_SHA256.items():
        path = MODEL_ROOT / rel
        if not path.is_file():
            mismatches.append(f"missing {rel}")
            continue
        actual = sha256_file(path)
        hashes[rel] = actual
        if actual != expected:
            mismatches.append(f"hash mismatch {rel}")
    if hashes.get("checkpoint/model.safetensors") == FOUNDATION_SHA:
        mismatches.append("checkpoint matches the foundation model; refusing to load it")
    receipt_path = MODEL_ROOT / "training-completion-receipt.json"
    if not receipt_path.is_file():
        mismatches.append("missing training-completion-receipt.json")
        receipt = {}
    else:
        receipt = json.loads(receipt_path.read_text())
        if receipt.get("schema") != "daisy-training-completion-receipt/v1":
            mismatches.append("completion receipt schema")
        if receipt.get("training_completed") is not True:
            mismatches.append("training_completed is not true")
        if receipt.get("activation_authorized") is not False:
            mismatches.append("completion receipt activation_authorized is not false")
        if receipt.get("final_model_sha256") != MODEL_SHA:
            mismatches.append("completion receipt final model hash")
        if receipt.get("foundation_model_sha256") != FOUNDATION_SHA:
            mismatches.append("completion receipt foundation hash")
        if receipt.get("final_model_differs_from_foundation") is not True:
            mismatches.append("completion receipt does not record a model difference")
        if receipt.get("optimizer_steps_completed") != 600:
            mismatches.append("completion receipt optimizer steps")
    auth_path = MODEL_ROOT / "authorization-receipt.json"
    if auth_path.is_file():
        auth = json.loads(auth_path.read_text())
        if auth.get("activationAuthorized") is True or auth.get("activation_authorized") is True:
            mismatches.append("authorization receipt claims activation")
    if mismatches:
        raise RuntimeError("; ".join(mismatches))
    return {
        "hashes": hashes,
        "receipt": {
            "training_completed": True,
            "activation_authorized": False,
            "optimizer_steps_completed": receipt.get("optimizer_steps_completed"),
            "epochs": receipt.get("epochs"),
            "train_loss": receipt.get("train_loss"),
            "eval_loss": receipt.get("eval_loss"),
            "train_runtime_seconds": receipt.get("train_runtime_seconds"),
            "branch": receipt.get("branch"),
            "commit": receipt.get("commit"),
            "notebook": (receipt.get("kaggle") or {}).get("notebook"),
            "notebook_version": (receipt.get("kaggle") or {}).get("version"),
        },
    }


def public_status() -> dict:
    with STATE_LOCK:
        ready = STATE["ready"]
        error = STATE["error"]
        status = STATE["status"]
        loaded_at = STATE["loaded_at"]
        identity = dict(STATE["identity"])
    body = {
        "status": "ready" if ready else status,
        "ready": ready,
        "service": "daisy-local-inference-staging",
        "runtime_id": RUNTIME_ID,
        "model_id": MODEL_ID,
        "model_version": MODEL_VERSION,
        "model_sha256": MODEL_SHA,
        "foundation_model_sha256": FOUNDATION_SHA,
        "differs_from_foundation": True if ready else None,
        "device": "cpu",
        "activation_authorized": False,
        "training_completed": bool(identity.get("training_completed")),
        "brain_activation_gate": "INACTIVE",
        "production_deployment": False,
        "authorization_scope": "optimizer-update",
        "error": error,
        "loaded_at": loaded_at,
        "host": "local-staging",
    }
    body.update({k: identity[k] for k in identity if k not in body})
    return body


ENGINE = {"tokenizer": None, "model": None}


def load_model() -> None:
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["TRANSFORMERS_OFFLINE"] = "1"
    try:
        verified = verify_artifacts()
        import torch
        from transformers import AutoModelForCausalLM, AutoTokenizer

        torch.set_num_threads(max(1, min(2, os.cpu_count() or 1)))
        tokenizer = AutoTokenizer.from_pretrained(str(CHECKPOINT), local_files_only=True)
        template_path = CHECKPOINT / "chat_template.jinja"
        if template_path.is_file() and not getattr(tokenizer, "chat_template", None):
            tokenizer.chat_template = template_path.read_text()
        model = AutoModelForCausalLM.from_pretrained(
            str(CHECKPOINT),
            local_files_only=True,
            dtype=torch.float32,
            low_cpu_mem_usage=True,
        )
        model.eval()
        model.config.use_cache = True
        ENGINE["tokenizer"] = tokenizer
        ENGINE["model"] = model
        with STATE_LOCK:
            STATE["ready"] = True
            STATE["status"] = "ready"
            STATE["error"] = None
            STATE["loaded_at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
            STATE["hashes"] = verified["hashes"]
            STATE["identity"] = verified["receipt"]
        print(f"[daisy] model ready sha256={MODEL_SHA} device=cpu activation_authorized=false", flush=True)
    except Exception as exc:
        with STATE_LOCK:
            STATE["ready"] = False
            STATE["status"] = "blocked"
            STATE["error"] = str(exc)
        print(f"[daisy] model blocked: {exc}", flush=True)
        traceback.print_exc()


def generate_reply(messages: list[dict], max_new_tokens: int, temperature: float) -> str:
    tokenizer = ENGINE["tokenizer"]
    model = ENGINE["model"]
    if tokenizer is None or model is None:
        raise RuntimeError("MODEL_NOT_READY")
    import torch

    max_new_tokens = max(1, min(int(max_new_tokens), 256))
    temperature = float(temperature)
    if temperature < 0 or temperature > 2:
        raise ValueError("temperature must be between 0 and 2")
    rendered = tokenizer.apply_chat_template(
        messages,
        add_generation_prompt=True,
        return_tensors="pt",
    )
    if not isinstance(rendered, torch.Tensor):
        rendered = rendered["input_ids"]
    max_input = CONTEXT_LENGTH - max_new_tokens
    if rendered.shape[-1] > max_input:
        rendered = rendered[:, -max_input:]
    attention = torch.ones_like(rendered)
    do_sample = temperature > 0
    generate_kwargs = {
        "input_ids": rendered,
        "attention_mask": attention,
        "max_new_tokens": max_new_tokens,
        "do_sample": do_sample,
        "pad_token_id": tokenizer.eos_token_id,
        "repetition_penalty": 1.15,
    }
    if do_sample:
        generate_kwargs["temperature"] = temperature
        generate_kwargs["top_p"] = 0.9
    with GENERATE_LOCK:
        with torch.inference_mode():
            output = model.generate(**generate_kwargs)
    text = tokenizer.decode(output[0, rendered.shape[-1]:], skip_special_tokens=True).strip()
    if not text:
        raise RuntimeError("EMPTY_GENERATION")
    return text


def conversation_path(conversation_id: str) -> Path:
    if not conversation_id or any(c not in "0123456789abcdef-" for c in conversation_id) or len(conversation_id) > 64:
        raise ValueError("invalid conversation id")
    return CONVERSATIONS / f"{conversation_id}.json"


def load_conversation(conversation_id: str) -> dict | None:
    path = conversation_path(conversation_id)
    if not path.is_file():
        return None
    return json.loads(path.read_text())


def save_conversation(record: dict) -> None:
    CONVERSATIONS.mkdir(parents=True, exist_ok=True)
    path = conversation_path(record["id"])
    path.write_text(json.dumps(record, indent=2))


def list_conversations() -> list[dict]:
    if not CONVERSATIONS.is_dir():
        return []
    items = []
    for path in CONVERSATIONS.glob("*.json"):
        try:
            record = json.loads(path.read_text())
        except (OSError, json.JSONDecodeError):
            continue
        messages = record.get("messages") or []
        preview = ""
        for message in messages:
            if message.get("role") == "user":
                preview = message.get("content", "")[:120]
        items.append({
            "id": record.get("id"),
            "title": record.get("title") or preview or "Conversation",
            "updated_at": record.get("updated_at"),
            "preview": preview,
        })
    items.sort(key=lambda item: item.get("updated_at") or "", reverse=True)
    return items


def trim_messages(messages: list[dict]) -> list[dict]:
    system = [message for message in messages if message["role"] == "system"][:1]
    rest = [message for message in messages if message["role"] != "system"][-16:]
    return system + rest


def normalize_messages(messages: list) -> list[dict]:
    if not isinstance(messages, list) or not messages:
        raise ValueError("messages are required")
    if len(messages) > 22:
        raise ValueError("message history exceeds the allowed size")
    cleaned = []
    total = 0
    for message in messages:
        if not isinstance(message, dict):
            raise ValueError("each message must be an object")
        role = message.get("role")
        content = message.get("content")
        if role not in ("system", "user", "assistant") or not isinstance(content, str):
            raise ValueError("each message needs a valid role and string content")
        if len(content) > 8000:
            raise ValueError("a message exceeds the allowed size")
        total += len(content)
        cleaned.append({"role": role, "content": content})
    if total > 20000:
        raise ValueError("combined prompt size exceeds the allowed limit")
    if cleaned[-1]["role"] != "user":
        raise ValueError("the last message must be from the user")
    return cleaned


def ensure_system(messages: list[dict]) -> list[dict]:
    if any(message["role"] == "system" for message in messages):
        return messages
    return [{"role": "system", "content": DAISY_SYSTEM}] + messages


def handle_chat(payload: dict) -> dict:
    if not STATE["ready"]:
        raise RuntimeError(STATE["error"] or "model is not ready")
    max_new_tokens = payload.get("max_new_tokens", 160)
    temperature = payload.get("temperature", 0.7)
    now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    conversation_id = payload.get("conversation_id")
    if payload.get("message") is not None and "messages" not in payload:
        text = payload.get("message")
        if not isinstance(text, str) or not text.strip():
            raise ValueError("message must be a non-empty string")
        record = load_conversation(conversation_id) if conversation_id else None
        if record is None:
            conversation_id = conversation_id or str(uuid.uuid4())
            record = {
                "id": conversation_id,
                "title": text.strip()[:80],
                "created_at": now,
                "messages": [{
                    "role": "system",
                    "content": DAISY_SYSTEM,
                }],
            }
        record["messages"].append({"role": "user", "content": text.strip()})
        record["messages"] = trim_messages(record["messages"])
        messages = normalize_messages(record["messages"])
    else:
        messages = ensure_system(normalize_messages(payload.get("messages")))
        record = None
        if conversation_id:
            record = load_conversation(conversation_id) or {
                "id": conversation_id,
                "title": next((m["content"][:80] for m in messages if m["role"] == "user"), "Conversation"),
                "created_at": now,
                "messages": [],
            }
            record["messages"] = messages
    started = time.time()
    reply = generate_reply(messages, max_new_tokens, temperature)
    if record is not None:
        record["messages"] = messages + [{"role": "assistant", "content": reply}]
        record["updated_at"] = now
        record["model_id"] = MODEL_ID
        record["model_sha256"] = MODEL_SHA
        save_conversation(record)
        conversation_id = record["id"]
    return {
        "status": "ok",
        "reply": reply,
        "conversation_id": conversation_id,
        "model_id": MODEL_ID,
        "model_version": MODEL_VERSION,
        "model_sha256": MODEL_SHA,
        "device": "cpu",
        "activation_authorized": False,
        "runtime_id": RUNTIME_ID,
        "duration_ms": int((time.time() - started) * 1000),
    }


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt: str, *args) -> None:
        print("[daisy] " + (fmt % args), flush=True)

    def _send(self, status: int, body: dict | bytes, content_type: str) -> None:
        if isinstance(body, dict):
            raw = json.dumps(body).encode()
            content_type = "application/json; charset=utf-8"
        else:
            raw = body
        try:
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(raw)
        except (BrokenPipeError, ConnectionResetError):
            return

    def _read_json(self) -> dict:
        length = int(self.headers.get("Content-Length", "0") or 0)
        if length > 64_000:
            raise ValueError("request body is too large")
        raw = self.rfile.read(length) if length else b""
        if not raw:
            return {}
        data = json.loads(raw)
        if not isinstance(data, dict):
            raise ValueError("JSON object required")
        return data

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path
        try:
            if path in ("/api/health", "/healthz", "/api/model"):
                body = public_status()
                status = 200 if body["ready"] or path == "/api/model" else 503
                self._send(status, body, "application/json")
                return
            if path == "/api/brain":
                self._send(200, brain_description(), "application/json")
                return
            if path == "/api/conversations":
                self._send(200, {"conversations": list_conversations()}, "application/json")
                return
            if path.startswith("/api/conversations/"):
                record = load_conversation(path.rsplit("/", 1)[-1])
                if record is None:
                    self._send(404, {"error": "conversation not found"}, "application/json")
                    return
                self._send(200, record, "application/json")
                return
            if path in ("/", "/index.html"):
                page = (STATIC / "index.html").read_bytes()
                self._send(200, page, "text/html; charset=utf-8")
                return
            rel = path.lstrip("/")
            candidate = STATIC / rel
            if rel and ".." not in rel and candidate.is_file():
                kind = "text/plain; charset=utf-8"
                if candidate.suffix == ".css":
                    kind = "text/css; charset=utf-8"
                elif candidate.suffix == ".js":
                    kind = "text/javascript; charset=utf-8"
                self._send(200, candidate.read_bytes(), kind)
                return
            self._send(404, {"error": "not found", "path": path}, "application/json")
        except Exception as exc:
            self._send(500, {"error": str(exc)}, "application/json")

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path == "/api/brain/solve":
            try:
                payload = self._read_json()
                problem = payload.get("problem")
                if not isinstance(problem, str) or not problem.strip():
                    self._send(400, {"error": "problem is required", "activation_authorized": False}, "application/json")
                    return
                self._send(200, run_brain(["solve", problem.strip()]), "application/json")
            except ValueError as exc:
                self._send(400, {"error": str(exc), "activation_authorized": False}, "application/json")
            except Exception as exc:
                self._send(500, {"error": str(exc), "activation_authorized": False}, "application/json")
            return
        if parsed.path != "/api/chat":
            self._send(404, {"error": "not found"}, "application/json")
            return
        try:
            payload = self._read_json()
            if not STATE["ready"]:
                self._send(503, {
                    "error": STATE["error"] or "model is still loading",
                    "status": STATE["status"],
                    "activation_authorized": False,
                    "model_id": MODEL_ID,
                }, "application/json")
                return
            self._send(200, handle_chat(payload), "application/json")
        except ValueError as exc:
            self._send(400, {"error": str(exc), "activation_authorized": False}, "application/json")
        except Exception as exc:
            self._send(500, {"error": str(exc), "activation_authorized": False, "model_id": MODEL_ID}, "application/json")

    def do_DELETE(self) -> None:
        parsed = urlparse(self.path)
        if not parsed.path.startswith("/api/conversations/"):
            self._send(404, {"error": "not found"}, "application/json")
            return
        try:
            path = conversation_path(parsed.path.rsplit("/", 1)[-1])
            if path.is_file():
                path.unlink()
            self._send(200, {"deleted": True}, "application/json")
        except ValueError as exc:
            self._send(400, {"error": str(exc)}, "application/json")


def main() -> None:
    with STATE_LOCK:
        STATE["status"] = "loading"
    thread = threading.Thread(target=load_model, name="daisy-model-load", daemon=True)
    thread.start()
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f"[daisy] listening http://{HOST}:{PORT} model={MODEL_ID} activation_authorized=false", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
