import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import {
  daisyVoiceWorkerSnapshot,
  shutdownDaisyVoiceWorker,
  synthesizeWithWarmWorker,
} from "../artifacts/api-server/src/lib/daisy-canonical-voice-worker.ts";
import { loadDaisyCanonicalVoiceProfile } from "../artifacts/api-server/src/lib/daisy-canonical-voice.ts";

function rssKb(pid: number | null): number | null {
  if (!pid) return null;
  try {
    const stat = readFileSync(`/proc/${pid}/status`, "utf8");
    const match = stat.match(/^VmRSS:\s+(\d+)\s+kB$/m);
    return match ? Number(match[1]) : null;
  } catch {
    return null;
  }
}

async function coldSpawnOnce(text: string): Promise<number> {
  const started = performance.now();
  await new Promise<void>((resolve, reject) => {
    const child = spawn(process.env.DAISY_VOICE_PYTHON?.trim() || "python3", [
      "scripts/daisy_canonical_voice_synthesize.py",
    ], { stdio: ["pipe", "pipe", "pipe"] });
    const stdout: Buffer[] = [];
    child.stdout.on("data", (chunk) => stdout.push(Buffer.from(chunk)));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) reject(new Error("cold synthesis failed"));
      else resolve();
    });
    child.stdin.end(JSON.stringify({
      text,
      voiceId: "F4",
      language: "en",
      speed: 0.9,
      totalSteps: 8,
    }));
  });
  return performance.now() - started;
}

async function main() {
  const profile = loadDaisyCanonicalVoiceProfile();
  const phrase = "Come and explore SOLVEX.";
  const parentRssBefore = Math.round(process.memoryUsage().rss / 1024);
  let coldMs: number | null = null;
  try {
    coldMs = await coldSpawnOnce(phrase);
  } catch (error) {
    coldMs = null;
    console.error(JSON.stringify({ coldError: error instanceof Error ? error.message : String(error) }));
  }

  shutdownDaisyVoiceWorker();
  const warmStart = performance.now();
  await synthesizeWithWarmWorker(phrase, profile);
  const firstWarmMs = performance.now() - warmStart;
  const afterFirst = daisyVoiceWorkerSnapshot();
  const workerRssAfterFirst = rssKb(afterFirst.pid);

  const secondStart = performance.now();
  await synthesizeWithWarmWorker("Sign in to continue on the terminal.", profile);
  const secondWarmMs = performance.now() - secondStart;
  const afterSecond = daisyVoiceWorkerSnapshot();

  const report = {
    phrase,
    coldSpawnMs: coldMs,
    firstWarmRequestMs: firstWarmMs,
    secondWarmRequestMs: secondWarmMs,
    parentRssKbBefore: parentRssBefore,
    parentRssKbAfter: Math.round(process.memoryUsage().rss / 1024),
    workerPid: afterSecond.pid,
    workerRssKbAfterFirst: workerRssAfterFirst,
    workerRssKbAfterSecond: rssKb(afterSecond.pid),
    reusedPid: afterFirst.pid === afterSecond.pid,
  };
  console.log(JSON.stringify(report, null, 2));
  shutdownDaisyVoiceWorker();
}

main().catch((error) => {
  console.error(error);
  shutdownDaisyVoiceWorker();
  process.exit(1);
});
