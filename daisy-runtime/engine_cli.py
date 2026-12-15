#!/usr/bin/env python3
"""CLI adapter for the existing first-party engine contract.

Usage: engine_cli.py --model <checkpoint> --prompt <text>

The resident Daisy server already holds the verified weights. This process
forwards the prompt to that server and prints the completion on stdout.
It does not load a second copy of the 538 MB checkpoint.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.request


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", required=True)
    parser.add_argument("--prompt", required=True)
    args = parser.parse_args()
    if not args.prompt.strip():
        print("prompt is empty", file=sys.stderr)
        return 2
    url = os.environ.get("DAISY_ENGINE_URL", "http://127.0.0.1:8080/api/chat")
    payload = json.dumps({
        "messages": [{"role": "user", "content": args.prompt}],
        "temperature": 0,
        "max_new_tokens": 128,
    }).encode()
    request = urllib.request.Request(
        url,
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=180) as response:
            body = json.loads(response.read().decode())
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode(errors="replace")
        print(detail or exc.reason, file=sys.stderr)
        return 1
    reply = body.get("reply")
    if not isinstance(reply, str) or not reply.strip():
        print("engine returned no completion", file=sys.stderr)
        return 1
    sys.stdout.write(reply)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
