#!/usr/bin/env python3
"""Persistent Supertonic 3 worker for Daisy canonical voice F4.

Loads the model once, then reads length-prefixed JSON requests from stdin and
writes length-prefixed WAV or error frames to stdout. Never substitutes another
voice or provider.
"""
from __future__ import annotations

import json
import os
import struct
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from verify_model_weights import verify_supertonic_weights


def read_exact(n: int) -> bytes:
    buf = bytearray()
    while len(buf) < n:
        chunk = sys.stdin.buffer.read(n - len(buf))
        if not chunk:
            return b""
        buf.extend(chunk)
    return bytes(buf)


def write_frame(status: int, payload: bytes) -> None:
    sys.stdout.buffer.write(struct.pack(">BI", status, len(payload)))
    sys.stdout.buffer.write(payload)
    sys.stdout.buffer.flush()


def fail_frame(message: str) -> None:
    write_frame(1, message.encode("utf8"))


def load_engine():
    os.environ.setdefault("SUPERTONIC_MODEL_REVISION", "724fb5abbf5502583fb520898d45929e62f02c0b")
    from supertonic import TTS

    tts = TTS(auto_download=True, intra_op_num_threads=1, inter_op_num_threads=1)
    verify_supertonic_weights()
    style = tts.get_voice_style(voice_name="F4")
    return tts, style


def synthesize(tts, style, payload: dict) -> bytes:
    text = payload.get("text")
    voice_id = payload.get("voiceId")
    language = payload.get("language", "en")
    speed = payload.get("speed", 0.9)
    total_steps = payload.get("totalSteps", 8)
    if not isinstance(text, str) or not text.strip():
        raise ValueError("TEXT_REQUIRED")
    if voice_id != "F4":
        raise ValueError("CANONICAL_VOICE_ID_REQUIRED")
    if language != "en":
        raise ValueError("CANONICAL_LANGUAGE_REQUIRED")
    if not isinstance(speed, (int, float)) or speed < 0.5 or speed > 2.0:
        raise ValueError("INVALID_SPEED")
    if not isinstance(total_steps, int) or total_steps < 1 or total_steps > 32:
        raise ValueError("INVALID_TOTAL_STEPS")
    wav, _duration = tts.synthesize(
        text.strip(),
        voice_style=style,
        lang="en",
        speed=float(speed),
        total_steps=int(total_steps),
    )
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / "daisy.wav"
        tts.save_audio(wav, str(out))
        data = out.read_bytes()
    if len(data) < 44 or data[0:4] != b"RIFF":
        raise ValueError("SUPERTONIC_INVALID_WAV")
    return data


def main() -> None:
    try:
        tts, style = load_engine()
    except Exception as exc:
        fail_frame(f"SUPERTONIC_IMPORT_OR_LOAD_FAILED:{exc}")
        raise SystemExit(2)

    write_frame(0, b"READY")

    while True:
        header = read_exact(4)
        if not header:
            return
        (length,) = struct.unpack(">I", header)
        if length < 2 or length > 16_384:
            fail_frame("INVALID_SYNTHESIS_REQUEST")
            continue
        raw = read_exact(length)
        if not raw:
            return
        try:
            payload = json.loads(raw.decode("utf8"))
            if not isinstance(payload, dict):
                raise ValueError("INVALID_SYNTHESIS_REQUEST")
            audio = synthesize(tts, style, payload)
            write_frame(0, audio)
        except Exception as exc:
            fail_frame(str(exc) or "DAISY_CANONICAL_VOICE_UNAVAILABLE")


if __name__ == "__main__":
    main()
