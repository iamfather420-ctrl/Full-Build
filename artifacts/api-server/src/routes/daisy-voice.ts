import { Router, type Request, type Response } from "express";
import {
  applyDaisyVoiceLexicon,
  daisyVoiceCacheKey,
  loadDaisyCanonicalVoiceProfile,
  synthesizeDaisyCanonicalVoice,
} from "../lib/daisy-canonical-voice.js";

const router = Router();

const ALLOWED_ORIGINS = new Set([
  "https://uarefake.com",
  "https://www.uarefake.com",
  "https://uarefake.space",
  "https://www.uarefake.space",
  "https://localhost",
  "capacitor://localhost",
  "ionic://localhost",
]);

const PUBLIC_WINDOW_MS = 10 * 60 * 1000;
const PUBLIC_MAX_REQUESTS = 30;
const CACHE_LIMIT = 64;
const MAX_TEXT_CHARS = 2000;

type CacheEntry = {
  body: Record<string, unknown>;
  storedAt: number;
};

const audioCache = new Map<string, CacheEntry>();
const publicHits = new Map<string, { count: number; resetAt: number }>();

export function resetDaisyVoiceStateForTests(): void {
  audioCache.clear();
  publicHits.clear();
}

function originAllowed(origin: string | undefined): boolean {
  return Boolean(origin && ALLOWED_ORIGINS.has(origin));
}

function applyCors(req: Request, res: Response): void {
  const origin = req.header("origin") ?? "";
  if (!ALLOWED_ORIGINS.has(origin)) return;
  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Credentials", "true");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.setHeader("Access-Control-Max-Age", "600");
}

function authenticatedTenant(req: Request): boolean {
  const tenantId = req.tenantClaims?.tenant_id;
  return Boolean(req.isAuthenticated?.() && typeof tenantId === "string" && tenantId.trim());
}

function clientKey(req: Request): string {
  const forwarded = req.header("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || req.ip || "unknown";
}

function allowPublicRequest(req: Request): boolean {
  const now = Date.now();
  const key = clientKey(req);
  const current = publicHits.get(key);
  if (!current || current.resetAt <= now) {
    publicHits.set(key, { count: 1, resetAt: now + PUBLIC_WINDOW_MS });
    return true;
  }
  if (current.count >= PUBLIC_MAX_REQUESTS) return false;
  current.count += 1;
  return true;
}

function sendError(res: Response, status: number, code: string, message: string): void {
  res.setHeader("Cache-Control", "no-store");
  res.status(status).json({
    ok: false,
    code,
    message,
    fallbackVoice: null,
    audioBase64: null,
  });
}

function authorize(req: Request, res: Response): boolean {
  if (authenticatedTenant(req)) return true;
  const origin = req.header("origin");
  if (!originAllowed(origin)) {
    sendError(res, 401, "DAISY_VOICE_AUTH_OR_ORIGIN_REQUIRED", "A tenant session or an allowed SOLVEX public origin is required.");
    return false;
  }
  if (!allowPublicRequest(req)) {
    sendError(res, 429, "DAISY_VOICE_RATE_LIMITED", "The public Daisy voice rate limit was reached.");
    return false;
  }
  return true;
}

function remember(cacheKey: string, body: Record<string, unknown>): void {
  if (audioCache.size >= CACHE_LIMIT) {
    const oldest = audioCache.keys().next().value;
    if (oldest) audioCache.delete(oldest);
  }
  audioCache.set(cacheKey, { body, storedAt: Date.now() });
}

router.options(["/profile", "/speak"], (req, res) => {
  applyCors(req, res);
  res.setHeader("Cache-Control", "no-store");
  if (!originAllowed(req.header("origin")) && !authenticatedTenant(req)) {
    sendError(res, 403, "ORIGIN_NOT_ALLOWED", "This origin is not allowed to request the Daisy voice profile.");
    return;
  }
  res.status(204).end();
});

router.get("/profile", (req, res) => {
  applyCors(req, res);
  res.setHeader("Cache-Control", "no-store");
  try {
    const profile = loadDaisyCanonicalVoiceProfile();
    res.status(200).json({
      ok: true,
      profileId: profile.profileId,
      canonical: true,
      provider: profile.provider,
      voiceId: profile.voiceId,
      voiceName: profile.voiceName,
      language: profile.language,
      speed: profile.speed,
      pitch: profile.pitch,
      style: profile.style,
      sampleRateHz: profile.sampleRateHz,
      outputFormat: profile.outputFormat,
      referenceAudioSha256: profile.referenceAudio.sha256,
      wordTimingsAvailable: profile.timings.wordTimingsAvailable,
      visemeTimingsAvailable: profile.timings.visemeTimingsAvailable,
    });
  } catch {
    sendError(res, 500, "DAISY_CANONICAL_VOICE_PROFILE_INVALID", "The canonical Daisy voice profile could not be loaded.");
  }
});

router.post("/speak", async (req, res) => {
  applyCors(req, res);
  res.setHeader("Cache-Control", "no-store");
  if (!authorize(req, res)) return;

  const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
  if (!text) {
    sendError(res, 400, "TEXT_REQUIRED", "A non-empty text field is required.");
    return;
  }
  if (text.length > MAX_TEXT_CHARS) {
    sendError(res, 400, "TEXT_TOO_LONG", `Text must be ${MAX_TEXT_CHARS} characters or fewer.`);
    return;
  }

  try {
    const profile = loadDaisyCanonicalVoiceProfile();
    const spokenText = applyDaisyVoiceLexicon(text, profile.lexicon);
    const cacheKey = daisyVoiceCacheKey(profile, spokenText);
    const cached = audioCache.get(cacheKey);
    if (cached) {
      res.status(200).json({ ...cached.body, cached: true });
      return;
    }

    const synthesized = await synthesizeDaisyCanonicalVoice(text);
    const body = {
      ok: true,
      cached: false,
      requestText: text,
      spokenText: synthesized.spokenText,
      profileId: synthesized.profile.profileId,
      provider: synthesized.profile.provider,
      voiceId: synthesized.profile.voiceId,
      contentType: "audio/wav",
      sampleRateHz: synthesized.profile.sampleRateHz,
      textSha256: synthesized.cacheKey,
      audioBase64: synthesized.audio.toString("base64"),
      wordTimings: null,
      visemes: null,
      timingsAvailable: false,
      fallbackVoice: null,
    };
    remember(synthesized.cacheKey, body);
    res.status(200).json(body);
  } catch (error) {
    const detail = error instanceof Error ? error.message : "DAISY_CANONICAL_VOICE_UNAVAILABLE";
    sendError(
      res,
      503,
      "DAISY_CANONICAL_VOICE_UNAVAILABLE",
      `The canonical Daisy voice is unavailable (${detail}). Clients must show text and must not substitute another voice.`,
    );
  }
});

export default router;
