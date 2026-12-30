import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

test.after(() => {
  shutdownDaisyVoiceWorker();
});
import {
  assessCanonicalVoiceMemoryFit,
  daisyVoiceWorkerSnapshot,
  shutdownDaisyVoiceWorker,
  splitDaisySpeechSentences,
  synthesizeWithWarmWorker,
} from "./daisy-canonical-voice-worker.js";
import {
  loadDaisyCanonicalVoiceProfile,
  setDaisyVoiceSynthesizerForTests,
  synthesizeDaisyCanonicalVoice,
} from "./daisy-canonical-voice.js";

const workerDouble = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../scripts/daisy_canonical_voice_worker_test_double.py",
);

function withWorkerEnv(run: () => Promise<void>, extra: Record<string, string> = {}): Promise<void> {
  const previous = {
    script: process.env.DAISY_VOICE_WORKER_SCRIPT,
    idle: process.env.DAISY_VOICE_WORKER_IDLE_MS,
    crashStart: process.env.DAISY_VOICE_WORKER_CRASH_ON_START,
    crashAfter: process.env.DAISY_VOICE_WORKER_CRASH_AFTER,
  };
  process.env.DAISY_VOICE_WORKER_SCRIPT = workerDouble;
  process.env.DAISY_VOICE_WORKER_IDLE_MS = extra.DAISY_VOICE_WORKER_IDLE_MS ?? "30000";
  if (extra.DAISY_VOICE_WORKER_CRASH_ON_START) {
    process.env.DAISY_VOICE_WORKER_CRASH_ON_START = extra.DAISY_VOICE_WORKER_CRASH_ON_START;
  } else {
    delete process.env.DAISY_VOICE_WORKER_CRASH_ON_START;
  }
  if (extra.DAISY_VOICE_WORKER_CRASH_AFTER) {
    process.env.DAISY_VOICE_WORKER_CRASH_AFTER = extra.DAISY_VOICE_WORKER_CRASH_AFTER;
  } else {
    delete process.env.DAISY_VOICE_WORKER_CRASH_AFTER;
  }
  return run().finally(() => {
    shutdownDaisyVoiceWorker();
    if (previous.script === undefined) delete process.env.DAISY_VOICE_WORKER_SCRIPT;
    else process.env.DAISY_VOICE_WORKER_SCRIPT = previous.script;
    if (previous.idle === undefined) delete process.env.DAISY_VOICE_WORKER_IDLE_MS;
    else process.env.DAISY_VOICE_WORKER_IDLE_MS = previous.idle;
    if (previous.crashStart === undefined) delete process.env.DAISY_VOICE_WORKER_CRASH_ON_START;
    else process.env.DAISY_VOICE_WORKER_CRASH_ON_START = previous.crashStart;
    if (previous.crashAfter === undefined) delete process.env.DAISY_VOICE_WORKER_CRASH_AFTER;
    else process.env.DAISY_VOICE_WORKER_CRASH_AFTER = previous.crashAfter;
  });
}

test("sentence splitter keeps ordered spoken chunks", () => {
  assert.deepEqual(
    splitDaisySpeechSentences("Come and explore SOLVEX. Sign in on the terminal! Then continue?"),
    ["Come and explore SOLVEX.", "Sign in on the terminal!", "Then continue?"],
  );
});

test("warm worker starts lazily and reuses one process", async () => {
  await withWorkerEnv(async () => {
    const profile = loadDaisyCanonicalVoiceProfile();
    assert.equal(daisyVoiceWorkerSnapshot().running, false);
    const first = await synthesizeWithWarmWorker("Hello.", profile);
    const pid = daisyVoiceWorkerSnapshot().pid;
    assert.ok(pid);
    assert.equal(first.subarray(0, 4).toString("ascii"), "RIFF");
    const second = await synthesizeWithWarmWorker("Again.", profile);
    assert.equal(daisyVoiceWorkerSnapshot().pid, pid);
    assert.equal(second.subarray(0, 4).toString("ascii"), "RIFF");
  });
});

test("worker crash fails closed and the next request restarts the worker", async () => {
  await withWorkerEnv(async () => {
    const profile = loadDaisyCanonicalVoiceProfile();
    await assert.rejects(() => synthesizeWithWarmWorker("Crash now.", profile), /DAISY_CANONICAL_VOICE_UNAVAILABLE/);
    delete process.env.DAISY_VOICE_WORKER_CRASH_AFTER;
    const recovered = await synthesizeWithWarmWorker("Recovered.", profile);
    assert.equal(recovered.subarray(0, 4).toString("ascii"), "RIFF");
    assert.equal(daisyVoiceWorkerSnapshot().ready, true);
  }, { DAISY_VOICE_WORKER_CRASH_AFTER: "1" });
});

test("512 MB free-plan memory refuses Supertonic load before the worker starts", async () => {
  const previous = process.env.DAISY_FORCE_MEMORY_LIMIT_BYTES;
  process.env.DAISY_FORCE_MEMORY_LIMIT_BYTES = String(512 * 1024 * 1024);
  try {
    const assessment = assessCanonicalVoiceMemoryFit();
    assert.equal(assessment.fits, false);
    const profile = loadDaisyCanonicalVoiceProfile();
    await assert.rejects(
      () => synthesizeWithWarmWorker("Hello.", profile),
      /DAISY_CANONICAL_VOICE_MEMORY_INSUFFICIENT/,
    );
    assert.equal(daisyVoiceWorkerSnapshot().running, false);
  } finally {
    if (previous === undefined) delete process.env.DAISY_FORCE_MEMORY_LIMIT_BYTES;
    else process.env.DAISY_FORCE_MEMORY_LIMIT_BYTES = previous;
  }
});

test("canonical synthesis failure stays fail-closed without a substitute voice", async () => {
  setDaisyVoiceSynthesizerForTests(null);
  await withWorkerEnv(async () => {
    await assert.rejects(() => synthesizeDaisyCanonicalVoice("No model path."), /DAISY_CANONICAL_VOICE_UNAVAILABLE|SUPERTONIC/);
  }, { DAISY_VOICE_WORKER_CRASH_ON_START: "1" });
});

test("idle shutdown stops the worker to release memory", async () => {
  await withWorkerEnv(async () => {
    const profile = loadDaisyCanonicalVoiceProfile();
    await synthesizeWithWarmWorker("Idle soon.", profile);
    assert.equal(daisyVoiceWorkerSnapshot().running, true);
    await new Promise((resolve) => setTimeout(resolve, 250));
    assert.equal(daisyVoiceWorkerSnapshot().running, false);
  }, { DAISY_VOICE_WORKER_IDLE_MS: "80" });
});
