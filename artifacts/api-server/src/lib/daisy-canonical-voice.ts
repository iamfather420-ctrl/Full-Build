import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  splitDaisySpeechSentences,
  synthesizeWithWarmWorker,
} from "./daisy-canonical-voice-worker.js";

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

async function synthesizeWithSupertonic(request: DaisyVoiceSynthesisRequest): Promise<Buffer> {
  return synthesizeWithWarmWorker(request.text, request.profile);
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

export async function synthesizeDaisyCanonicalVoiceChunks(text: string): Promise<{
  profile: DaisyCanonicalVoiceProfile;
  chunks: Array<{ sequence: number; spokenText: string; audio: Buffer; cacheKey: string }>;
}> {
  const profile = loadDaisyCanonicalVoiceProfile();
  const sentences = splitDaisySpeechSentences(text);
  if (sentences.length === 0) throw new Error("TEXT_REQUIRED");
  const chunks = [];
  for (const [index, sentence] of sentences.entries()) {
    const synthesized = await synthesizeDaisyCanonicalVoice(sentence);
    chunks.push({
      sequence: index + 1,
      spokenText: synthesized.spokenText,
      audio: synthesized.audio,
      cacheKey: synthesized.cacheKey,
    });
  }
  return { profile, chunks };
}

export { splitDaisySpeechSentences };
