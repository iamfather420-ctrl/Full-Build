import { readFileSync } from "node:fs";
import { Router, type Request, type Response } from "express";
import {
  applyDaisyVoiceLexicon,
  daisyVoiceCacheKey,
  loadDaisyCanonicalVoiceProfile,
  synthesizeDaisyCanonicalVoice,
} from "../lib/daisy-canonical-voice.js";
import {
  daisyClientWeightCatalog,
  daisyVoiceClientModulePath,
  loadDaisyVoiceWeightManifest,
  openDaisyVoiceFileStream,
  resolveDaisyClientRuntime,
  resolveDaisyClientWeight,
} from "../lib/daisy-voice-weights.js";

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

router.options(["/profile", "/speak", "/client", "/client.mjs", "/weights/:dir/:file", "/runtime/:file"], (req, res) => {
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

function authorizeAsset(req: Request, res: Response): boolean {
  if (authenticatedTenant(req)) return true;
  const origin = req.header("origin");
  if (!originAllowed(origin)) {
    sendError(res, 401, "DAISY_VOICE_AUTH_OR_ORIGIN_REQUIRED", "A tenant session or an allowed SOLVEX public origin is required.");
    return false;
  }
  return true;
}

router.get("/client", (req, res) => {
  applyCors(req, res);
  res.setHeader("Cache-Control", "no-store");
  if (!authorizeAsset(req, res)) return;
  try {
    const profile = loadDaisyCanonicalVoiceProfile();
    const manifest = loadDaisyVoiceWeightManifest();
    const weights = daisyClientWeightCatalog();
    res.status(200).json({
      ok: true,
      schema: "daisy-canonical-voice-client/v1",
      profileId: profile.profileId,
      provider: profile.provider,
      voiceId: profile.voiceId,
      language: profile.language,
      speed: profile.speed,
      sampleRateHz: profile.sampleRateHz,
      outputFormat: profile.outputFormat,
      totalSteps: 8,
      synthesis: "client-onnxruntime-web-wasm",
      browserNativeTts: false,
      modelId: manifest.supertonic.modelId,
      modelRevision: manifest.supertonic.revision,
      clientModuleUrlPath: "/api/daisy/voice/client.mjs",
      runtime: {
        name: "onnxruntime-web",
        version: "1.23.0",
        moduleUrlPath: "/api/daisy/voice/runtime/ort.wasm.min.mjs",
        wasmDirUrlPath: "/api/daisy/voice/runtime/",
      },
      weights,
      weightsReady: weights.every((file) => file.available),
      fallbackVoice: null,
    });
  } catch {
    sendError(res, 500, "DAISY_CANONICAL_VOICE_PROFILE_INVALID", "The canonical Daisy voice client contract could not be loaded.");
  }
});

router.get("/client.mjs", (req, res) => {
  applyCors(req, res);
  if (!authorizeAsset(req, res)) return;
  try {
    const body = readFileSync(daisyVoiceClientModulePath());
    res.setHeader("Content-Type", "text/javascript; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=300");
    res.status(200).send(body);
  } catch {
    sendError(res, 503, "DAISY_CANONICAL_VOICE_CLIENT_UNAVAILABLE", "The Daisy voice client module is unavailable.");
  }
});

router.get("/weights/:dir/:file", (req, res) => {
  applyCors(req, res);
  if (!authorizeAsset(req, res)) return;
  const relativePath = `${req.params.dir}/${req.params.file}`;
  try {
    const resolved = resolveDaisyClientWeight(relativePath);
    res.setHeader("Content-Type", relativePath.endsWith(".json") ? "application/json" : "application/octet-stream");
    res.setHeader("Content-Length", String(resolved.bytes));
    res.setHeader("X-Checksum-SHA256", resolved.sha256);
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    openDaisyVoiceFileStream(resolved.absolutePath).pipe(res);
  } catch (error) {
    const detail = error instanceof Error ? error.message : "DAISY_VOICE_WEIGHT_UNAVAILABLE";
    const status = detail === "DAISY_VOICE_WEIGHT_NOT_ALLOWED" ? 404 : 503;
    sendError(res, status, detail, "The requested canonical voice weight is unavailable.");
  }
});

router.get("/runtime/:file", (req, res) => {
  applyCors(req, res);
  if (!authorizeAsset(req, res)) return;
  try {
    const resolved = resolveDaisyClientRuntime(req.params.file);
    res.setHeader("Content-Type", resolved.contentType);
    res.setHeader("Content-Length", String(resolved.bytes));
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    openDaisyVoiceFileStream(resolved.absolutePath).pipe(res);
  } catch (error) {
    const detail = error instanceof Error ? error.message : "DAISY_VOICE_RUNTIME_UNAVAILABLE";
    const status = detail === "DAISY_VOICE_RUNTIME_NOT_ALLOWED" ? 404 : 503;
    sendError(res, status, detail, "The Daisy voice WASM runtime is unavailable.");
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
