#!/usr/bin/env python3
"""Synthesize Daisy canonical speech with Supertonic 3 voice F4.

Reads one JSON object from stdin and writes a WAV file to stdout.
Never substitutes another voice or provider.
"""
from __future__ import annotations

import json
import os
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from verify_model_weights import verify_supertonic_weights


def fail(message: str, code: int = 2) -> None:
    sys.stderr.write(message + "\n")
    raise SystemExit(code)


def main() -> None:
    try:
        payload = json.load(sys.stdin)
    except Exception:
        fail("INVALID_SYNTHESIS_REQUEST")

    text = payload.get("text")
    voice_id = payload.get("voiceId")
    language = payload.get("language", "en")
    speed = payload.get("speed", 0.9)
    total_steps = payload.get("totalSteps", 8)
    if not isinstance(text, str) or not text.strip():
        fail("TEXT_REQUIRED")
    if voice_id != "F4":
        fail("CANONICAL_VOICE_ID_REQUIRED")
    if language != "en":
        fail("CANONICAL_LANGUAGE_REQUIRED")
    if not isinstance(speed, (int, float)) or speed < 0.5 or speed > 2.0:
        fail("INVALID_SPEED")
    if not isinstance(total_steps, int) or total_steps < 1 or total_steps > 32:
        fail("INVALID_TOTAL_STEPS")

    try:
        os.environ.setdefault("SUPERTONIC_MODEL_REVISION", "724fb5abbf5502583fb520898d45929e62f02c0b")
        from supertonic import TTS
    except Exception as exc:
        fail(f"SUPERTONIC_IMPORT_FAILED:{exc}")

    try:
        tts = TTS(auto_download=True, intra_op_num_threads=1, inter_op_num_threads=1)
        verify_supertonic_weights()
        style = tts.get_voice_style(voice_name="F4")
        wav, _duration = tts.synthesize(
            text.strip(),
            voice_style=style,
            lang="en",
            speed=float(speed),
            total_steps=int(total_steps),
        )
    except Exception as exc:
        fail(f"SUPERTONIC_SYNTHESIS_FAILED:{exc}")

    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / "daisy.wav"
        tts.save_audio(wav, str(out))
        data = out.read_bytes()
    if len(data) < 44 or data[0:4] != b"RIFF":
        fail("SUPERTONIC_INVALID_WAV")
    sys.stdout.buffer.write(data)


if __name__ == "__main__":
    main()
