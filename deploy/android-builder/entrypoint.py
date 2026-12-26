#!/usr/bin/env python3
import base64
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path, PurePosixPath

MAX_FILES = 900
MAX_FILE_BYTES = 2 * 1024 * 1024
MAX_TOTAL_BYTES = 12 * 1024 * 1024
MAX_OUTPUT_BYTES = 40 * 1024 * 1024
EXPECTED_DEVICE = "Motorola XT2417-1 fogo / Android 15 / ARM64"
EXPECTED_PACKAGE = "com.uarefake.solvex"
WORKSPACE = Path("/workspace")
PROJECT = WORKSPACE / "project"

def fail(reason):
    print(json.dumps({"state": "SOFTWARE_ARTIFACT_BUILD_BLOCKED", "reason": reason,
                      "networkAccess": False, "dependencyInstallPerformed": False,
                      "customerArtifactExecuted": False}, separators=(",", ":")))
    raise SystemExit(0)

def run(command, cwd=None, env=None):
    result = subprocess.run(command, cwd=cwd, env=env, text=True, stdout=subprocess.PIPE,
                            stderr=subprocess.STDOUT, timeout=1100, check=False)
    if result.returncode != 0:
        fail("ANDROID_BUILD_OR_VERIFICATION_FAILED")
    return result.stdout

def main():
    raw = sys.stdin.buffer.read(24 * 1024 * 1024 + 1)
    if len(raw) > 24 * 1024 * 1024:
        fail("ANDROID_BUILD_INPUT_TOO_LARGE")
    try:
        payload = json.loads(raw)
    except Exception:
        fail("ANDROID_BUILD_INPUT_INVALID_JSON")
    if not isinstance(payload, dict) or payload.get("schemaVersion") != 1:
        fail("ANDROID_BUILD_INPUT_INVALID")
    if payload.get("family") != "android" or payload.get("kind") != "mobile_app" or payload.get("target") != "android" or payload.get("format") != "apk":
        fail("ANDROID_BUILD_TARGET_MISMATCH")
    if payload.get("targetDevice") != EXPECTED_DEVICE:
        fail("ANDROID_DEVICE_TARGET_MISMATCH")
    image = payload.get("toolchainImageDigest", "")
    if not isinstance(image, str) or not re.search(r"^(?:sha256:[a-f0-9]{64}|.+@sha256:[a-f0-9]{64})$", image):
        fail("ANDROID_TOOLCHAIN_IMAGE_NOT_PINNED")
    policy = payload.get("policy")
    if not isinstance(policy, dict) or policy.get("networkAccess") is not False or policy.get("dependencyInstallAllowed") is not False or policy.get("customerArtifactExecutionAllowed") is not False:
        fail("ANDROID_BUILD_POLICY_REJECTED")
    files = payload.get("files")
    if not isinstance(files, list) or not files or len(files) > MAX_FILES:
        fail("ANDROID_SOURCE_FILE_SET_INVALID")
    if PROJECT.exists():
        shutil.rmtree(PROJECT)
    PROJECT.mkdir(parents=True)
    total = 0
    source_digest = hashlib.sha256()
    seen = set()
    for item in files:
        if not isinstance(item, dict):
            fail("ANDROID_SOURCE_FILE_INVALID")
        path = item.get("path")
        encoded = item.get("contentBase64")
        if not isinstance(path, str) or not isinstance(encoded, str):
            fail("ANDROID_SOURCE_FILE_INVALID")
        relative = PurePosixPath(path)
        if relative.is_absolute() or not relative.parts or any(part in ("", ".", "..") or part.startswith(".") for part in relative.parts):
            fail("ANDROID_SOURCE_PATH_REJECTED")
        if path in seen:
            fail("ANDROID_SOURCE_DUPLICATE_PATH")
        seen.add(path)
        try:
            data = base64.b64decode(encoded, validate=True)
        except Exception:
            fail("ANDROID_SOURCE_BASE64_INVALID")
        if base64.b64encode(data).decode("ascii") != encoded or len(data) > MAX_FILE_BYTES:
            fail("ANDROID_SOURCE_FILE_LIMIT")
        total += len(data)
        source_digest.update(path.encode("utf-8"))
        source_digest.update(bytes([0]))
        source_digest.update(data)
        source_digest.update(bytes([0]))
        if total > MAX_TOTAL_BYTES:
            fail("ANDROID_SOURCE_TOTAL_LIMIT")
        destination = PROJECT.joinpath(*relative.parts)
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.write_bytes(data)

    required = ["solvex-source-manifest.json", "settings.gradle.kts", "build.gradle.kts", "gradle.properties",
                "app/build.gradle.kts", "app/src/main/AndroidManifest.xml",
                "app/src/main/java/com/uarefake/solvex/MainActivity.java",
                "app/src/main/java/com/uarefake/solvex/DraftStore.java",
                "app/src/main/java/com/uarefake/solvex/TokenVault.java",
                "app/src/main/java/com/uarefake/solvex/ShareFileProvider.java",
                "app/src/main/java/com/uarefake/solvex/PkceUtil.java",
                "app/src/test/java/com/uarefake/solvex/PkceUtilTest.java"]
    if any(name not in seen for name in required):
        fail("ANDROID_PROJECT_REQUIRED_SOURCE_MISSING")
    source_manifest_path = PROJECT / "solvex-source-manifest.json"
    try:
        source_manifest_bytes = source_manifest_path.read_bytes()
        source_manifest = json.loads(source_manifest_bytes.decode("utf-8"))
    except Exception:
        fail("ANDROID_SOURCE_MANIFEST_INVALID")
    if (source_manifest.get("schema") != "SOLVEX_ANDROID_SOURCE_SNAPSHOT_V1" or
            source_manifest.get("sourceRepository") != "iamfather420-ctrl/app-builder-workspace" or
            source_manifest.get("sourceCommit") != "11b7a25b2f5b64ef92de63004829d2af3c2fb1d3" or
            source_manifest.get("packageName") != EXPECTED_PACKAGE or
            source_manifest.get("targetDevice") != EXPECTED_DEVICE):
        fail("ANDROID_SOURCE_MANIFEST_MISMATCH")
    source_bundle_sha256 = source_digest.hexdigest()
    source_manifest_sha256 = hashlib.sha256(source_manifest_bytes).hexdigest()

    cache_source = Path("/opt/solvex-gradle-cache")
    cache_target = WORKSPACE / "gradle-cache"
    if not cache_target.exists():
        shutil.copytree(cache_source, cache_target, dirs_exist_ok=True)
    env = os.environ.copy()
    env["GRADLE_USER_HOME"] = str(cache_target)
    env["HOME"] = str(WORKSPACE / "home")
    env["TMPDIR"] = str(WORKSPACE / "tmp")
    env["JAVA_TOOL_OPTIONS"] = "-Djava.io.tmpdir=" + env["TMPDIR"]
    Path(env["HOME"]).mkdir(parents=True, exist_ok=True)
    Path(env["TMPDIR"]).mkdir(parents=True, exist_ok=True)
    gradle = "/opt/gradle-9.3.1/bin/gradle"
    run([gradle, "--offline", "--no-daemon", "--no-build-cache", "--stacktrace",
         ":app:assembleDebug", ":app:testDebugUnitTest"], cwd=PROJECT, env=env)

    test_results = PROJECT / "app/build/test-results/testDebugUnitTest"
    test_files = sorted(test_results.glob("TEST-*.xml")) if test_results.is_dir() else []
    test_count = failures = errors = 0
    for test_file in test_files:
        try:
            suite = ET.parse(test_file).getroot()
            test_count += int(suite.attrib.get("tests", "0"))
            failures += int(suite.attrib.get("failures", "0"))
            errors += int(suite.attrib.get("errors", "0"))
        except Exception:
            fail("ANDROID_UNIT_TEST_RESULTS_INVALID")
    if test_count < 1 or failures != 0 or errors != 0:
        fail("ANDROID_UNIT_TESTS_FAILED")

    apk = PROJECT / "app/build/outputs/apk/debug/app-debug.apk"
    if not apk.is_file():
        fail("ANDROID_APK_OUTPUT_MISSING")
    apk_bytes = apk.read_bytes()
    if not apk_bytes or len(apk_bytes) > MAX_OUTPUT_BYTES:
        fail("ANDROID_APK_SIZE_LIMIT")
    try:
        with zipfile.ZipFile(apk, "r") as archive:
            bad = archive.testzip()
            names = set(archive.namelist())
            if bad or not {"AndroidManifest.xml", "classes.dex", "resources.arsc"}.issubset(names):
                fail("ANDROID_APK_ARCHIVE_INVALID")
            abis = sorted({match.group(1) for name in names
                           if (match := re.match(r"lib/([^/]+)/.+", name))})
    except Exception:
        fail("ANDROID_APK_ARCHIVE_INVALID")
    if abis and "arm64-v8a" not in abis:
        fail("ANDROID_APK_ARM64_NATIVE_LIBRARY_MISSING")
    verify = run(["/opt/android-sdk-linux/build-tools/36.0.0/apksigner", "verify", "--verbose", str(apk)])
    badging = run(["/opt/android-sdk-linux/build-tools/36.0.0/aapt", "dump", "badging", str(apk)])
    package_match = re.search(r"^package: name='([^']+)'", badging, re.MULTILINE)
    min_match = re.search(r"^sdkVersion:'(\d+)'", badging, re.MULTILINE)
    target_match = re.search(r"^targetSdkVersion:'(\d+)'", badging, re.MULTILINE)
    package_name = package_match.group(1) if package_match else ""
    min_sdk = int(min_match.group(1)) if min_match else 0
    target_sdk = int(target_match.group(1)) if target_match else 0
    if package_name != EXPECTED_PACKAGE or min_sdk != 26 or target_sdk != 35:
        fail("ANDROID_APK_PACKAGE_OR_SDK_METADATA_REJECTED")
    recipe_hash = hashlib.sha256((Path(__file__).read_bytes() + b"\n" +
                                  Path("/opt/solvex-builder/recipe.json").read_bytes())).hexdigest()
    output = {
        "state": "SOFTWARE_ARTIFACT_BUILT",
        "family": "android", "kind": "mobile_app", "target": "android", "format": "apk",
        "contentType": "application/octet-stream",
        "entrypoint": "com.uarefake.solvex.MainActivity",
        "artifactBase64": base64.b64encode(apk_bytes).decode("ascii"),
        "artifactSha256": hashlib.sha256(apk_bytes).hexdigest(),
        "buildRecipeSha256": recipe_hash,
        "unitTestCount": test_count,
        "sourceRepository": source_manifest["sourceRepository"],
        "sourceCommit": source_manifest["sourceCommit"],
        "sourceManifestSha256": source_manifest_sha256,
        "sourceBundleSha256": source_bundle_sha256,
        "sizeBytes": len(apk_bytes),
        "toolchainImageDigest": image,
        "androidBuildReceipt": {
            "packageName": package_name, "minSdkVersion": min_sdk, "targetSdkVersion": target_sdk,
            "nativeAbis": abis, "signatureVerified": True, "unitTestsPassed": True,
            "buildVariant": "debug", "targetDevice": EXPECTED_DEVICE, "unitTestCount": test_count,
            "sourceRepository": source_manifest["sourceRepository"],
            "sourceCommit": source_manifest["sourceCommit"],
            "sourceManifestSha256": source_manifest_sha256,
            "sourceBundleSha256": source_bundle_sha256
        },
        "networkAccess": False, "dependencyInstallPerformed": False, "customerArtifactExecuted": False
    }
    encoded_output = json.dumps(output, separators=(",", ":"))
    if len(encoded_output.encode("utf-8")) > 64 * 1024 * 1024:
        fail("ANDROID_BUILDER_OUTPUT_LIMIT")
    print(encoded_output)

if __name__ == "__main__":
    try:
        main()
    except SystemExit:
        raise
    except Exception:
        fail("ANDROID_BUILDER_INTERNAL_ERROR")
