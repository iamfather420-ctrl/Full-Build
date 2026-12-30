import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export type DaisyCanonicalVoiceProfile = {
  schema: string;
  profileId: string;
  canonical: true;
  provider: "supertonic-3";
  modelId: string;
  voiceId: "F4";
  voiceName: string;
  language: "en";
  speed: number;
  pitch: number;
  style: string;
  totalSteps: number;
  sampleRateHz: number;
  outputFormat: "wav";
  lexicon: Record<string, string>;
  timings: {
    wordTimingsAvailable: false;
    visemeTimingsAvailable: false;
    reason: string;
  };
  referenceAudio: {
    sha256: string;
    path: string;
  };
};

export type DaisyVoiceSynthesisRequest = {
  text: string;
  profile: DaisyCanonicalVoiceProfile;
};

export type DaisyVoiceSynthesizer = (request: DaisyVoiceSynthesisRequest) => Promise<Buffer>;

const PROFILE_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../config/daisy-canonical-voice.json",
);

let cachedProfile: DaisyCanonicalVoiceProfile | null = null;
let synthesizerOverride: DaisyVoiceSynthesizer | null = null;

export function loadDaisyCanonicalVoiceProfile(
  profilePath: string = PROFILE_PATH,
): DaisyCanonicalVoiceProfile {
  if (cachedProfile && profilePath === PROFILE_PATH) return cachedProfile;
  const parsed = JSON.parse(readFileSync(profilePath, "utf8")) as DaisyCanonicalVoiceProfile;
  if (
    parsed.schema !== "solvex-daisy-canonical-voice/v1" ||
    parsed.canonical !== true ||
    parsed.provider !== "supertonic-3" ||
    parsed.voiceId !== "F4" ||
    parsed.language !== "en" ||
    parsed.outputFormat !== "wav" ||
    typeof parsed.profileId !== "string" ||
    typeof parsed.speed !== "number" ||
    typeof parsed.referenceAudio?.sha256 !== "string"
  ) {
    throw new Error("DAISY_CANONICAL_VOICE_PROFILE_INVALID");
  }
  if (profilePath === PROFILE_PATH) cachedProfile = parsed;
  return parsed;
}

export function applyDaisyVoiceLexicon(text: string, lexicon: Record<string, string>): string {
  let next = text;
  const entries = Object.entries(lexicon).sort((a, b) => b[0].length - a[0].length);
  for (const [from, to] of entries) {
    next = next.split(from).join(to);
  }
  return next;
}

export function daisyVoiceCacheKey(profile: DaisyCanonicalVoiceProfile, text: string): string {
  return createHash("sha256")
    .update(profile.profileId)
    .update("\0")
    .update(profile.provider)
    .update("\0")
    .update(profile.voiceId)
    .update("\0")
    .update(String(profile.speed))
    .update("\0")
    .update(text)
    .digest("hex");
}

export function setDaisyVoiceSynthesizerForTests(synthesizer: DaisyVoiceSynthesizer | null): void {
  synthesizerOverride = synthesizer;
}

function pythonBinary(): string {
  return process.env.DAISY_VOICE_PYTHON?.trim() || "python3";
}

function synthesizerScript(): string {
  return process.env.DAISY_VOICE_SYNTH_SCRIPT?.trim() ||
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../scripts/daisy_canonical_voice_synthesize.py");
}

async function synthesizeWithSupertonic(request: DaisyVoiceSynthesisRequest): Promise<Buffer> {
  const python = pythonBinary();
  const script = synthesizerScript();
  const timeoutMs = Number(process.env.DAISY_VOICE_SYNTH_TIMEOUT_MS ?? 60_000);
  return await new Promise<Buffer>((resolve, reject) => {
    const child = spawn(python, [script], {
      stdio: ["pipe", "pipe", "pipe"],
      env: process.env,
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("DAISY_CANONICAL_VOICE_TIMEOUT"));
    }, Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 60_000);

    child.stdout.on("data", (chunk) => stdout.push(Buffer.from(chunk)));
    child.stderr.on("data", (chunk) => stderr.push(Buffer.from(chunk)));
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(Buffer.concat(stderr).toString("utf8").trim() || "DAISY_CANONICAL_VOICE_UNAVAILABLE"));
        return;
      }
      const audio = Buffer.concat(stdout);
      if (audio.length < 44 || audio.subarray(0, 4).toString("ascii") !== "RIFF") {
        reject(new Error("DAISY_CANONICAL_VOICE_INVALID_AUDIO"));
        return;
      }
      resolve(audio);
    });
    child.stdin.end(JSON.stringify({
      text: request.text,
      voiceId: request.profile.voiceId,
      language: request.profile.language,
      speed: request.profile.speed,
      totalSteps: request.profile.totalSteps,
    }));
  });
}

export async function synthesizeDaisyCanonicalVoice(text: string): Promise<{
  profile: DaisyCanonicalVoiceProfile;
  spokenText: string;
  audio: Buffer;
  cacheKey: string;
}> {
  const profile = loadDaisyCanonicalVoiceProfile();
  const spokenText = applyDaisyVoiceLexicon(text, profile.lexicon);
  const cacheKey = daisyVoiceCacheKey(profile, spokenText);
  const synthesizer = synthesizerOverride ?? synthesizeWithSupertonic;
  const audio = await synthesizer({ text: spokenText, profile });
  if (profile.voiceId !== "F4" || profile.provider !== "supertonic-3") {
    throw new Error("DAISY_CANONICAL_VOICE_PROFILE_INVALID");
  }
  return { profile, spokenText, audio, cacheKey };
}
