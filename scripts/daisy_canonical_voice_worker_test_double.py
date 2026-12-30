#!/usr/bin/env python3
"""Deterministic worker double for unit tests. Does not load Supertonic."""
from __future__ import annotations

import json
import os
import struct
import sys
import time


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


def wav_fixture() -> bytes:
    header = bytearray(44)
    header[0:4] = b"RIFF"
    header[4:8] = (36).to_bytes(4, "little")
    header[8:12] = b"WAVE"
    header[12:16] = b"fmt "
    header[16:20] = (16).to_bytes(4, "little")
    header[20:22] = (1).to_bytes(2, "little")
    header[22:24] = (1).to_bytes(2, "little")
    header[24:28] = (44100).to_bytes(4, "little")
    header[28:32] = (88200).to_bytes(4, "little")
    header[32:34] = (2).to_bytes(2, "little")
    header[34:36] = (16).to_bytes(2, "little")
    header[36:40] = b"data"
    header[40:44] = (0).to_bytes(4, "little")
    return bytes(header)


def main() -> None:
    if os.environ.get("DAISY_VOICE_WORKER_CRASH_ON_START") == "1":
        raise SystemExit(3)
    write_frame(0, b"READY")
    jobs = 0
    crash_after = int(os.environ.get("DAISY_VOICE_WORKER_CRASH_AFTER", "0") or "0")
    delay_ms = int(os.environ.get("DAISY_VOICE_WORKER_DELAY_MS", "0") or "0")
    while True:
        header = read_exact(4)
        if not header:
            return
        (length,) = struct.unpack(">I", header)
        raw = read_exact(length)
        if not raw:
            return
        payload = json.loads(raw.decode("utf8"))
        if delay_ms > 0:
            time.sleep(delay_ms / 1000)
        jobs += 1
        if crash_after and jobs >= crash_after:
            raise SystemExit(9)
        text = str(payload.get("text") or "")
        if payload.get("voiceId") != "F4":
            write_frame(1, b"CANONICAL_VOICE_ID_REQUIRED")
            continue
        write_frame(0, wav_fixture() + text.encode("utf8")[:0])


if __name__ == "__main__":
    main()
