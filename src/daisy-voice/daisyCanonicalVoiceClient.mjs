/**
 * First-party Daisy canonical voice client.
 *
 * Runs the official Supertonic 3 ONNX models in the browser or Android WebView
 * with ONNX Runtime Web / WASM. The F4 style, 0.9 speed, and 44.1 kHz WAV
 * output match the server profile. This is not SpeechSynthesis or Android TTS.
 *
 * Pipeline adapted from the MIT-licensed Supertonic web helper
 * (Copyright (c) 2025 Supertone Inc.).
 */

export const DAISY_CANONICAL_VOICE_CLIENT = "daisy-canonical-voice-client/v1";
export const DAISY_CANONICAL_TOTAL_STEPS = 8;
export const DAISY_CANONICAL_SPEED = 0.9;
export const DAISY_CANONICAL_LANG = "en";

const AVAILABLE_LANGS = new Set([
  "en", "ko", "ja", "ar", "bg", "cs", "da", "de", "el", "es", "et", "fi", "fr",
  "hi", "hr", "hu", "id", "it", "lt", "lv", "nl", "pl", "pt", "ro", "ru", "sk",
  "sl", "sv", "tr", "uk", "vi", "na",
]);

function flattenNumbers(data) {
  return data.flat(Infinity);
}

async function sha256Hex(buffer) {
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function fetchPinned(url, expectedSha256, fetchImpl = fetch) {
  const response = await fetchImpl(url, { credentials: "include" });
  if (!response.ok) {
    throw new Error(`DAISY_VOICE_ASSET_HTTP_${response.status}`);
  }
  const buffer = await response.arrayBuffer();
  const actual = await sha256Hex(buffer);
  if (actual !== expectedSha256) {
    throw new Error("DAISY_VOICE_WEIGHT_CHECKSUM_MISMATCH");
  }
  return buffer;
}

export class UnicodeProcessor {
  constructor(indexer) {
    this.indexer = indexer;
  }

  preprocessText(text, lang) {
    text = text.normalize("NFKD");
    text = text.replace(/[\u{1F600}-\u{1F64F}\u{1F300}-\u{1F5FF}\u{1F680}-\u{1F6FF}\u{1F700}-\u{1F77F}\u{1F780}-\u{1F7FF}\u{1F800}-\u{1F8FF}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FA6F}\u{1FA70}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F1E6}-\u{1F1FF}]+/gu, "");
    const replacements = {
      "–": "-", "‑": "-", "—": "-", "¯": " ", "_": " ",
      "\u201C": '"', "\u201D": '"', "\u2018": "'", "\u2019": "'",
      "´": "'", "`": "'", "[": " ", "]": " ", "|": " ", "/": " ",
      "#": " ", "→": " ", "←": " ",
    };
    for (const [from, to] of Object.entries(replacements)) text = text.replaceAll(from, to);
    text = text.replace(/[♥☆♡©\\]/g, "");
    text = text.replaceAll("@", " at ").replaceAll("e.g.,", "for example, ").replaceAll("i.e.,", "that is, ");
    text = text.replace(/ ,/g, ",").replace(/ \./g, ".").replace(/ !/g, "!").replace(/ \?/g, "?").replace(/ ;/g, ";").replace(/ :/g, ":").replace(/ '/g, "'");
    text = text.replace(/(["'`])\1+/g, "$1");
    text = text.replace(/\s+/g, " ").trim();
    if (!/[.!?;:,'"')\]}…。」』】〉》›»]$/.test(text)) text += ".";
    if (!AVAILABLE_LANGS.has(lang)) throw new Error(`DAISY_VOICE_LANG_INVALID:${lang}`);
    return `<${lang}>${text}</${lang}>`;
  }

  encode(text, lang) {
    const processed = this.preprocessText(text, lang);
    const ids = [];
    for (const char of processed) {
      const codePoint = char.codePointAt(0);
      ids.push(codePoint < this.indexer.length ? this.indexer[codePoint] : -1);
    }
    return ids;
  }
}

export function chunkDaisyVoiceText(text, maxLen = 300) {
  if (typeof text !== "string") throw new Error("DAISY_VOICE_TEXT_REQUIRED");
  const paragraphs = text.trim().split(/\n\s*\n+/).filter((part) => part.trim());
  const chunks = [];
  for (let paragraph of paragraphs) {
    paragraph = paragraph.trim();
    if (!paragraph) continue;
    const sentences = paragraph.split(/(?<!Mr\.|Mrs\.|Ms\.|Dr\.|Prof\.|Sr\.|Jr\.|Ph\.D\.|etc\.|e\.g\.|i\.e\.|vs\.|Inc\.|Ltd\.|Co\.|Corp\.|St\.|Ave\.|Blvd\.)(?<!\b[A-Z]\.)(?<=[.!?])\s+/);
    let current = "";
    for (const sentence of sentences) {
      if (current.length + sentence.length + 1 <= maxLen) {
        current += (current ? " " : "") + sentence;
      } else {
        if (current) chunks.push(current.trim());
        current = sentence;
      }
    }
    if (current) chunks.push(current.trim());
  }
  return chunks;
}

export function writeDaisyVoiceWav(audioData, sampleRate) {
  const dataSize = audioData.length * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const writeString = (offset, value) => {
    for (let i = 0; i < value.length; i += 1) view.setUint8(offset + i, value.charCodeAt(i));
  };
  writeString(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, "data");
  view.setUint32(40, dataSize, true);
  const pcm = new Int16Array(buffer, 44, audioData.length);
  for (let i = 0; i < audioData.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, audioData[i]));
    pcm[i] = Math.floor(clamped * 32767);
  }
  return buffer;
}

function lengthMask(length, maxLen) {
  const mask = new Float32Array(maxLen);
  for (let i = 0; i < Math.min(length, maxLen); i += 1) mask[i] = 1;
  return mask;
}

export class DaisyCanonicalVoiceClient {
  constructor({ ort, contract, sessions, style, processor, cfgs }) {
    this.ort = ort;
    this.contract = contract;
    this.sessions = sessions;
    this.style = style;
    this.processor = processor;
    this.cfgs = cfgs;
    this.sampleRateHz = cfgs.ae.sample_rate;
  }

  async speak(text, { lang = DAISY_CANONICAL_LANG, onProgress } = {}) {
    const spoken = String(text ?? "").trim();
    if (!spoken) throw new Error("TEXT_REQUIRED");
    const maxLen = lang === "ko" || lang === "ja" ? 120 : 300;
    const chunks = chunkDaisyVoiceText(spoken, maxLen);
    const parts = [];
    let durationSec = 0;
    for (let i = 0; i < chunks.length; i += 1) {
      const result = await this.inferChunk(chunks[i], lang, onProgress);
      if (parts.length > 0) {
        parts.push(new Float32Array(Math.floor(0.3 * this.sampleRateHz)));
        durationSec += 0.3;
      }
      parts.push(result.wav);
      durationSec += result.durationSec;
    }
    const total = parts.reduce((sum, part) => sum + part.length, 0);
    const wav = new Float32Array(total);
    let offset = 0;
    for (const part of parts) {
      wav.set(part, offset);
      offset += part.length;
    }
    const wavBytes = writeDaisyVoiceWav(wav, this.sampleRateHz);
    return {
      ok: true,
      profileId: this.contract.profileId,
      provider: this.contract.provider,
      voiceId: this.contract.voiceId,
      speed: this.contract.speed,
      sampleRateHz: this.sampleRateHz,
      durationSec,
      contentType: "audio/wav",
      wav,
      wavBytes,
      fallbackVoice: null,
    };
  }

  async inferChunk(text, lang, onProgress) {
    const ids = this.processor.encode(text, lang);
    const textIds = new this.ort.Tensor("int64", BigInt64Array.from(ids.map((value) => BigInt(value))), [1, ids.length]);
    const textMask = new this.ort.Tensor("float32", lengthMask(ids.length, ids.length), [1, 1, ids.length]);
    const durationOut = await this.sessions.duration.run({
      text_ids: textIds,
      style_dp: this.style.dp,
      text_mask: textMask,
    });
    const durationSec = Number(durationOut.duration.data[0]) / this.contract.speed;
    const textEmb = (await this.sessions.encoder.run({
      text_ids: textIds,
      style_ttl: this.style.ttl,
      text_mask: textMask,
    })).text_emb;

    const sampleRate = this.sampleRateHz;
    const chunkSize = this.cfgs.ae.base_chunk_size * this.cfgs.ttl.chunk_compress_factor;
    const wavLen = Math.floor(durationSec * sampleRate);
    const latentLen = Math.floor((wavLen + chunkSize - 1) / chunkSize);
    const latentDim = this.cfgs.ttl.latent_dim * this.cfgs.ttl.chunk_compress_factor;
    const latentMaskArr = lengthMask(Math.floor((wavLen + chunkSize - 1) / chunkSize), latentLen);
    const xt = new Float32Array(latentDim * latentLen);
    for (let i = 0; i < xt.length; i += 1) {
      const u1 = Math.max(0.0001, Math.random());
      const u2 = Math.random();
      xt[i] = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    }
    for (let dim = 0; dim < latentDim; dim += 1) {
      for (let t = 0; t < latentLen; t += 1) xt[dim * latentLen + t] *= latentMaskArr[t];
    }
    let xtTensor = new this.ort.Tensor("float32", xt, [1, latentDim, latentLen]);
    const latentMask = new this.ort.Tensor("float32", latentMaskArr, [1, 1, latentLen]);
    const totalStep = new this.ort.Tensor("float32", Float32Array.from([DAISY_CANONICAL_TOTAL_STEPS]), [1]);
    for (let step = 0; step < DAISY_CANONICAL_TOTAL_STEPS; step += 1) {
      onProgress?.(step + 1, DAISY_CANONICAL_TOTAL_STEPS);
      const current = new this.ort.Tensor("float32", Float32Array.from([step]), [1]);
      const denoised = await this.sessions.estimator.run({
        noisy_latent: xtTensor,
        text_emb: textEmb,
        style_ttl: this.style.ttl,
        latent_mask: latentMask,
        text_mask: textMask,
        current_step: current,
        total_step: totalStep,
      });
      xtTensor = denoised.denoised_latent;
    }
    const wavTensor = (await this.sessions.vocoder.run({ latent: xtTensor })).wav_tts;
    return { wav: Float32Array.from(wavTensor.data), durationSec };
  }
}

export async function loadDaisyCanonicalVoiceClient({
  apiBase,
  ort,
  fetchImpl = fetch,
} = {}) {
  if (!apiBase) throw new Error("DAISY_VOICE_API_BASE_REQUIRED");
  const base = apiBase.replace(/\/$/, "");
  const contractResponse = await fetchImpl(`${base}/api/daisy/voice/client`, { credentials: "include" });
  const contract = await contractResponse.json();
  if (!contractResponse.ok || contract.ok !== true) {
    throw new Error(contract.code || "DAISY_CANONICAL_VOICE_CLIENT_UNAVAILABLE");
  }
  if (contract.voiceId !== "F4" || contract.provider !== "supertonic-3" || contract.speed !== 0.9) {
    throw new Error("DAISY_CANONICAL_VOICE_PROFILE_MISMATCH");
  }

  const runtime = ort ?? await import(/* @vite-ignore */ `${base}${contract.runtime.moduleUrlPath}`);
  runtime.env.wasm.wasmPaths = `${base}${contract.runtime.wasmDirUrlPath}`;
  runtime.env.wasm.numThreads = 1;

  const assets = {};
  for (const file of contract.weights) {
    if (!file.available) throw new Error("DAISY_VOICE_WEIGHT_MISSING");
    assets[file.path] = await fetchPinned(`${base}${file.urlPath}`, file.sha256, fetchImpl);
  }

  const cfgs = JSON.parse(new TextDecoder().decode(assets["onnx/tts.json"]));
  const indexer = JSON.parse(new TextDecoder().decode(assets["onnx/unicode_indexer.json"]));
  const styleJson = JSON.parse(new TextDecoder().decode(assets["voice_styles/F4.json"]));
  const sessionOpts = { executionProviders: ["wasm"], graphOptimizationLevel: "all" };
  const sessions = {
    duration: await runtime.InferenceSession.create(new Uint8Array(assets["onnx/duration_predictor.onnx"]), sessionOpts),
    encoder: await runtime.InferenceSession.create(new Uint8Array(assets["onnx/text_encoder.onnx"]), sessionOpts),
    estimator: await runtime.InferenceSession.create(new Uint8Array(assets["onnx/vector_estimator.onnx"]), sessionOpts),
    vocoder: await runtime.InferenceSession.create(new Uint8Array(assets["onnx/vocoder.onnx"]), sessionOpts),
  };
  const style = {
    ttl: new runtime.Tensor("float32", Float32Array.from(flattenNumbers(styleJson.style_ttl.data)), styleJson.style_ttl.dims),
    dp: new runtime.Tensor("float32", Float32Array.from(flattenNumbers(styleJson.style_dp.data)), styleJson.style_dp.dims),
  };
  return new DaisyCanonicalVoiceClient({
    ort: runtime,
    contract,
    sessions,
    style,
    processor: new UnicodeProcessor(indexer),
    cfgs,
  });
}
