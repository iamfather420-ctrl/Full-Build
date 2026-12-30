import { createHash } from "node:crypto";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

export const DAISY_CLIENT_WEIGHT_FILES = [
  "onnx/duration_predictor.onnx",
  "onnx/text_encoder.onnx",
  "onnx/vector_estimator.onnx",
  "onnx/vocoder.onnx",
  "onnx/tts.json",
  "onnx/unicode_indexer.json",
  "voice_styles/F4.json",
] as const;

export const DAISY_CLIENT_RUNTIME_FILES = [
  "ort.wasm.min.mjs",
  "ort-wasm-simd-threaded.mjs",
  "ort-wasm-simd-threaded.wasm",
] as const;

export type DaisyClientWeightFile = (typeof DAISY_CLIENT_WEIGHT_FILES)[number];
export type DaisyClientRuntimeFile = (typeof DAISY_CLIENT_RUNTIME_FILES)[number];

type Manifest = {
  schema: string;
  supertonic: {
    modelId: string;
    revision: string;
    cacheDirName: string;
    files: Record<string, string>;
  };
};

const checksumCache = new Map<string, string>();

function manifestPath(): string {
  return process.env.SOLVEX_MODEL_WEIGHT_MANIFEST?.trim() || path.join(REPO_ROOT, "config/model-weight-manifest.json");
}

export function loadDaisyVoiceWeightManifest(): Manifest {
  const manifest = JSON.parse(readFileSync(manifestPath(), "utf8")) as Manifest;
  if (manifest.schema !== "solvex-interim-model-weight-manifest/v1") {
    throw new Error("DAISY_VOICE_WEIGHT_MANIFEST_INVALID");
  }
  return manifest;
}

export function daisySupertonicCacheDir(manifest = loadDaisyVoiceWeightManifest()): string {
  const override = process.env.SUPERTONIC_CACHE_DIR?.trim();
  if (override) return override;
  return path.join(os.homedir(), ".cache", manifest.supertonic.cacheDirName);
}

export function daisyVoiceRuntimeDir(): string {
  return process.env.DAISY_VOICE_RUNTIME_DIR?.trim() || path.join(REPO_ROOT, "public/daisy-voice/ort");
}

export function daisyVoiceClientModulePath(): string {
  return path.join(REPO_ROOT, "src/daisy-voice/daisyCanonicalVoiceClient.mjs");
}

function sha256File(filePath: string): string {
  const cached = checksumCache.get(filePath);
  if (cached) return cached;
  const digest = createHash("sha256").update(readFileSync(filePath)).digest("hex");
  checksumCache.set(filePath, digest);
  return digest;
}

export function resetDaisyVoiceWeightCacheForTests(): void {
  checksumCache.clear();
}

export function resolveDaisyClientWeight(relativePath: string): {
  absolutePath: string;
  sha256: string;
  bytes: number;
} {
  if (!DAISY_CLIENT_WEIGHT_FILES.includes(relativePath as DaisyClientWeightFile)) {
    throw new Error("DAISY_VOICE_WEIGHT_NOT_ALLOWED");
  }
  const manifest = loadDaisyVoiceWeightManifest();
  const expected = manifest.supertonic.files[relativePath];
  if (!expected) throw new Error("DAISY_VOICE_WEIGHT_UNPINNED");
  const absolutePath = path.join(daisySupertonicCacheDir(manifest), relativePath);
  if (!existsSync(absolutePath) || !statSync(absolutePath).isFile()) {
    throw new Error("DAISY_VOICE_WEIGHT_MISSING");
  }
  const actual = sha256File(absolutePath);
  if (actual !== expected.toLowerCase()) {
    throw new Error("DAISY_VOICE_WEIGHT_CHECKSUM_MISMATCH");
  }
  return { absolutePath, sha256: actual, bytes: statSync(absolutePath).size };
}

export function resolveDaisyClientRuntime(fileName: string): {
  absolutePath: string;
  bytes: number;
  contentType: string;
} {
  if (!DAISY_CLIENT_RUNTIME_FILES.includes(fileName as DaisyClientRuntimeFile)) {
    throw new Error("DAISY_VOICE_RUNTIME_NOT_ALLOWED");
  }
  const absolutePath = path.join(daisyVoiceRuntimeDir(), fileName);
  if (!existsSync(absolutePath) || !statSync(absolutePath).isFile()) {
    throw new Error("DAISY_VOICE_RUNTIME_MISSING");
  }
  const contentType = fileName.endsWith(".wasm")
    ? "application/wasm"
    : "text/javascript; charset=utf-8";
  return { absolutePath, bytes: statSync(absolutePath).size, contentType };
}

export function daisyClientWeightCatalog(): Array<{
  path: string;
  urlPath: string;
  sha256: string;
  bytes: number | null;
  available: boolean;
}> {
  const manifest = loadDaisyVoiceWeightManifest();
  return DAISY_CLIENT_WEIGHT_FILES.map((relativePath) => {
    try {
      const resolved = resolveDaisyClientWeight(relativePath);
      return {
        path: relativePath,
        urlPath: `/api/daisy/voice/weights/${relativePath}`,
        sha256: resolved.sha256,
        bytes: resolved.bytes,
        available: true,
      };
    } catch {
      return {
        path: relativePath,
        urlPath: `/api/daisy/voice/weights/${relativePath}`,
        sha256: manifest.supertonic.files[relativePath] ?? "",
        bytes: null,
        available: false,
      };
    }
  });
}

export function openDaisyVoiceFileStream(absolutePath: string) {
  return createReadStream(absolutePath);
}
