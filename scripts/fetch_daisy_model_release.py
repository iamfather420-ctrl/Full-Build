#!/usr/bin/env python3
"""Fetch the pinned Daisy model release and verify its manifest and model digests."""
import hashlib
import json
import os
import pathlib
import re
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request


class _StripAuthRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Never forward GitHub credentials across an HTTP redirect."""
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        redirected = super().redirect_request(req, fp, code, msg, headers, newurl)
        if redirected is not None:
            redirected.remove_header("Authorization")
        return redirected


OPENER = urllib.request.build_opener(_StripAuthRedirectHandler())
ACTIVE_TOKEN = None

REPOSITORY = os.environ.get("DAISY_MODEL_RELEASE_REPOSITORY", "iamfather420-ctrl/Full-Build")
RELEASE_TAG = os.environ.get("DAISY_MODEL_RELEASE_TAG", "daisy-model-45661493760")
EXPECTED_MANIFEST_SHA256 = os.environ.get(
    "DAISY_MODEL_MANIFEST_SHA256",
    "2df0edee400b7c5dce5f8ad2062de60a63876228c23edb3f42b4a331fbf4fc64",
).lower()
EXPECTED_MODEL_SHA256 = os.environ.get(
    "DAISY_MODEL_SHA256",
    "d158c64ff056f3c76fbbc6f4824c53e5ffd5de94931f71db5a418cb1df9e50fd",
).lower()
EXPECTED_MODEL_BYTES = int(os.environ.get("DAISY_MODEL_BYTES", "105454176"))
EXPECTED_DATASET_SHA256 = "79a9c60a64357713b98c90f1bffc82066f0b48cb3cc2b9e155cdd6229845a6f7"
EXPECTED_MODEL_ID = "HuggingFaceTB/SmolLM2-135M-Instruct"
EXPECTED_LLAMA_CPP_COMMIT = "c74c71a6f7a0b06df30f979520e5d9a86a4d60ad"
DESTINATION = pathlib.Path(os.environ.get("DAISY_MODEL_PATH", "/opt/daisy/model.gguf"))
API = f"https://api.github.com/repos/{REPOSITORY}/releases/tags/{urllib.parse.quote(RELEASE_TAG, safe='')}"


def request(url: str, accept: str = "application/vnd.github+json", token: str | None = None):
    headers = {
        "Accept": accept,
        "User-Agent": "Daisy-First-Party-Model-Loader/1",
        "X-GitHub-Api-Version": "2022-11-28",
    }
    # Credentials are sent only to api.github.com and stripped on redirects.
    credential = token if token is not None else ACTIVE_TOKEN
    if credential and urllib.parse.urlparse(url).hostname == "api.github.com":
        headers["Authorization"] = f"Bearer {credential}"
    req = urllib.request.Request(url, headers=headers)
    return OPENER.open(req, timeout=60)


def select_release() -> dict:
    """Select the first configured credential that can read the exact pinned release."""
    global ACTIVE_TOKEN
    candidates = []
    for key in ("SOLVEX_DAISY_MODEL", "GITHUB_TOKEN"):
        value = os.environ.get(key, "").strip()
        if value and all(value != existing for _, existing in candidates):
            candidates.append((key, value))
    if not candidates:
        raise RuntimeError("BLOCKED: no GitHub credential is configured for the private Daisy model release")

    failures = []
    for key, value in candidates:
        try:
            with request(API, token=value) as response:
                release = json.load(response)
            if release.get("tag_name") != RELEASE_TAG or release.get("draft") or release.get("prerelease"):
                raise RuntimeError("release metadata does not match the pinned published release")
            assets = {asset["name"]: asset for asset in release.get("assets", [])}
            if "daisy-model.gguf" not in assets or "daisy-model-manifest.json" not in assets:
                raise RuntimeError("release is missing the pinned model or manifest asset")
            ACTIVE_TOKEN = value
            print(f"Daisy release access authenticated using {key}.")
            return release
        except urllib.error.HTTPError as exc:
            # Do not print credential values or response bodies; private-repo 404s
            # are intentionally indistinguishable from missing resources at GitHub.
            failures.append(f"{key}:HTTP_{exc.code}")
        except (OSError, ValueError, RuntimeError) as exc:
            failures.append(f"{key}:{type(exc).__name__}")
    raise RuntimeError(
        "BLOCKED: no configured GitHub credential can read the pinned Daisy release ("
        + ", ".join(failures)
        + ")"
    )


def main() -> int:
    if not re.fullmatch(r"[a-f0-9]{64}", EXPECTED_MANIFEST_SHA256):
        raise RuntimeError("BLOCKED: Daisy manifest SHA-256 pin is missing or invalid")
    if not re.fullmatch(r"[a-f0-9]{64}", EXPECTED_MODEL_SHA256):
        raise RuntimeError("BLOCKED: Daisy model SHA-256 pin is missing or invalid")

    release = select_release()
    if release.get("immutable") is not True and not EXPECTED_MANIFEST_SHA256:
        raise RuntimeError("BLOCKED: release is not GitHub-immutable and has no manifest digest pin")

    assets = {asset["name"]: asset for asset in release.get("assets", [])}
    manifest_asset = assets["daisy-model-manifest.json"]
    model_asset = assets["daisy-model.gguf"]

    with request(f"https://api.github.com/repos/{REPOSITORY}/releases/assets/{manifest_asset['id']}", "application/octet-stream") as response:
        manifest_bytes = response.read()
    manifest_digest = hashlib.sha256(manifest_bytes).hexdigest()
    if manifest_digest != EXPECTED_MANIFEST_SHA256:
        raise RuntimeError("BLOCKED: Daisy release manifest does not match the pinned SHA-256")
    if manifest_asset.get("digest") not in (None, f"sha256:{manifest_digest}"):
        raise RuntimeError("BLOCKED: GitHub manifest asset digest does not match downloaded manifest")
    manifest = json.loads(manifest_bytes)

    expected_source_run = RELEASE_TAG.removeprefix("daisy-model-")
    checks = {
        "schema": "daisy-gguf-release/v1",
        "status": "CONVERTED_AND_GENERATION_OBSERVED",
        "model_id": EXPECTED_MODEL_ID,
        "source_training_run_id": expected_source_run,
        "dataset_sha256": EXPECTED_DATASET_SHA256,
        "llama_cpp_commit": EXPECTED_LLAMA_CPP_COMMIT,
        "format": "GGUF",
        "quantization": "Q4_K_M",
        "file": "daisy-model.gguf",
        "sha256": EXPECTED_MODEL_SHA256,
        "bytes": EXPECTED_MODEL_BYTES,
        "generation_observed": True,
        "activation_authorized": False,
    }
    for key, expected in checks.items():
        if manifest.get(key) != expected:
            raise RuntimeError(f"BLOCKED: Daisy release manifest field {key!r} failed verification")
    if model_asset.get("digest") not in (None, f"sha256:{EXPECTED_MODEL_SHA256}"):
        raise RuntimeError("BLOCKED: GitHub model asset digest does not match the pinned model SHA-256")
    if model_asset.get("size") != EXPECTED_MODEL_BYTES:
        raise RuntimeError("BLOCKED: GitHub model asset size does not match the pinned manifest")

    DESTINATION.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(prefix="daisy-model-", suffix=".gguf", dir=str(DESTINATION.parent))
    os.close(fd)
    try:
        digest = hashlib.sha256()
        size = 0
        with request(f"https://api.github.com/repos/{REPOSITORY}/releases/assets/{model_asset['id']}", "application/octet-stream") as response, open(temporary, "wb") as output:
            while True:
                chunk = response.read(1024 * 1024)
                if not chunk:
                    break
                output.write(chunk)
                digest.update(chunk)
                size += len(chunk)
        if digest.hexdigest() != EXPECTED_MODEL_SHA256 or size != EXPECTED_MODEL_BYTES:
            raise RuntimeError("BLOCKED: downloaded Daisy model failed pinned SHA-256/size verification")
        os.replace(temporary, DESTINATION)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)

    integrity_mode = "GITHUB_IMMUTABLE" if release.get("immutable") is True else "MANIFEST_AND_MODEL_SHA256_PINNED"
    print(json.dumps({
        "status": "MODEL_FILE_VERIFIED",
        "release_tag": RELEASE_TAG,
        "release_integrity": integrity_mode,
        "manifest_sha256": manifest_digest,
        "model_path": str(DESTINATION),
        "bytes": size,
        "sha256": digest.hexdigest(),
        "activation_authorized": False,
    }, indent=2))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:
        print(str(exc), file=sys.stderr)
        raise SystemExit(2)
