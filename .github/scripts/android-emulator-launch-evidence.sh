#!/usr/bin/env bash
# Install the already-built debug APKs on a real emulator, run instrumentation,
# and capture launch evidence. This script must fail if the emulator run or
# evidence capture does not succeed.
set -euo pipefail

ARTIFACT_DIR="${ARTIFACT_DIR:-artifacts}"
EVIDENCE_DIR="${EVIDENCE_DIR:-android-runtime-evidence}"
PACKAGE_NAME="${PACKAGE_NAME:-com.aistudio.daisycore.mmtai99}"
DEBUG_APK="${ARTIFACT_DIR}/app-debug.apk"
TEST_APK="${ARTIFACT_DIR}/app-debug-androidTest.apk"
PROVENANCE="${ARTIFACT_DIR}/PROVENANCE.txt"

mkdir -p "${EVIDENCE_DIR}"

adb_retry() {
  local attempt
  for attempt in 1 2 3 4 5 6 7 8; do
    if adb "$@"; then
      return 0
    fi
    echo "adb $* failed (attempt ${attempt}/8); waiting for the emulator."
    adb wait-for-device || true
    sleep 3
  done
  echo "adb $* failed after retries."
  adb devices -l || true
  return 1
}

wait_for_boot() {
  local attempt boot_state
  adb wait-for-device
  for attempt in $(seq 1 90); do
    boot_state="$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r' || true)"
    if [ "${boot_state}" = "1" ]; then
      echo "sys.boot_completed=1 after ${attempt} checks."
      return 0
    fi
    sleep 2
  done
  echo "Emulator did not reach sys.boot_completed=1."
  adb devices -l || true
  return 1
}

wait_for_package_manager() {
  local attempt
  for attempt in $(seq 1 60); do
    if adb shell pm path android >/dev/null 2>&1; then
      echo "Package manager is ready after ${attempt} checks."
      return 0
    fi
    sleep 2
  done
  echo "Package manager did not become ready."
  adb shell dumpsys package 2>&1 | tail -n 40 || true
  return 1
}

require_file() {
  local path="$1"
  if [ ! -s "${path}" ]; then
    echo "Required evidence file is missing or empty: ${path}"
    return 1
  fi
}

test -f "${DEBUG_APK}"
test -f "${TEST_APK}"
test -f "${PROVENANCE}"
test -f "${ARTIFACT_DIR}/SHA256SUMS.txt"

# Confirm this job is validating the APK produced by the assemble job.
(
  cd "${ARTIFACT_DIR}"
  sha256sum -c SHA256SUMS.txt
)
grep -qx "commit=${GITHUB_SHA}" "${PROVENANCE}"
grep -qx "package=${PACKAGE_NAME}" "${PROVENANCE}"
TEST_PACKAGE="$(awk -F= '/^test_package=/{print $2}' "${PROVENANCE}")"
test -n "${TEST_PACKAGE}"
DEBUG_SHA256="$(sha256sum "${DEBUG_APK}" | awk '{print $1}')"
grep -qx "debug_apk_sha256=${DEBUG_SHA256}" "${PROVENANCE}"

{
  echo "reused_debug_apk=${DEBUG_APK}"
  echo "reused_debug_apk_sha256=${DEBUG_SHA256}"
  echo "reused_test_apk=${TEST_APK}"
  echo "commit=${GITHUB_SHA}"
  echo "run_id=${GITHUB_RUN_ID}"
  echo "run_attempt=${GITHUB_RUN_ATTEMPT}"
} > "${EVIDENCE_DIR}/apk-reuse.txt"

wait_for_boot
wait_for_package_manager

adb_retry shell settings put global package_verifier_enable 0
adb_retry shell settings put global verifier_verify_adb_installs 0
adb_retry shell settings put global verifier_timeout 300000

adb_retry install -r -t "${DEBUG_APK}"
adb_retry install -r -t "${TEST_APK}"

installed_path="$(adb shell pm path "${PACKAGE_NAME}" | tr -d '\r')"
echo "${installed_path}" | tee "${EVIDENCE_DIR}/installed-package.txt"
echo "${installed_path}" | grep -q "package:"

set +e
adb shell am instrument -w -r "${TEST_PACKAGE}/androidx.test.runner.AndroidJUnitRunner" \
  | tee "${EVIDENCE_DIR}/instrumentation.txt"
instrument_status=$?
set -e
require_file "${EVIDENCE_DIR}/instrumentation.txt"
if [ "${instrument_status}" -ne 0 ]; then
  echo "Instrumentation command failed with status ${instrument_status}."
  exit "${instrument_status}"
fi
if grep -q "FAILURES!!!" "${EVIDENCE_DIR}/instrumentation.txt"; then
  echo "Instrumentation reported test failures."
  exit 1
fi
if ! grep -q "OK (" "${EVIDENCE_DIR}/instrumentation.txt"; then
  echo "Instrumentation did not report OK."
  exit 1
fi

adb_retry shell am force-stop "${PACKAGE_NAME}"
resolve_output="$(adb shell cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.LAUNCHER "${PACKAGE_NAME}" 2>&1 | tr -d '\r')"
printf '%s\n' "${resolve_output}" | tee "${EVIDENCE_DIR}/launcher-resolve.txt"
launcher_component="$(printf '%s\n' "${resolve_output}" | grep -E "^${PACKAGE_NAME}/" | tail -n 1)"
if [ -z "${launcher_component}" ]; then
  echo "Unable to resolve MAIN/LAUNCHER activity for ${PACKAGE_NAME}."
  exit 1
fi
echo "Resolved launcher component: ${launcher_component}"
set +e
launch_output="$(adb shell am start -W -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n "${launcher_component}" 2>&1)"
launch_status=$?
set -e
printf '%s\n' "${launch_output}" | tee "${EVIDENCE_DIR}/launcher-start.txt"
if [ "${launch_status}" -ne 0 ]; then
  echo "Launcher intent failed with status ${launch_status}."
  exit "${launch_status}"
fi
if ! printf '%s\n' "${launch_output}" | grep -q "Status: ok"; then
  echo "Launcher intent returned without Status: ok."
  exit 1
fi

adb_retry shell sleep 8
adb exec-out screencap -p > "${EVIDENCE_DIR}/solvex-android-launch.png"
require_file "${EVIDENCE_DIR}/solvex-android-launch.png"
python3 - "${EVIDENCE_DIR}/solvex-android-launch.png" <<'PY'
import pathlib, sys
path = pathlib.Path(sys.argv[1])
data = path.read_bytes()
if not data.startswith(b"\x89PNG\r\n\x1a\n"):
    raise SystemExit(f"{path} is not a PNG screenshot from the emulator")
if len(data) < 1024:
    raise SystemExit(f"{path} is too small to be a real emulator screenshot")
print(f"Captured emulator screenshot {path} ({len(data)} bytes)")
PY

adb shell dumpsys activity activities > "${EVIDENCE_DIR}/activity-state.txt"
require_file "${EVIDENCE_DIR}/activity-state.txt"
if ! grep -q "${PACKAGE_NAME}" "${EVIDENCE_DIR}/activity-state.txt"; then
  echo "Activity dump does not mention ${PACKAGE_NAME}."
  exit 1
fi

adb logcat -d -t 3000 > "${EVIDENCE_DIR}/logcat.txt"
require_file "${EVIDENCE_DIR}/logcat.txt"

echo "Emulator launch evidence captured from a real device run."
