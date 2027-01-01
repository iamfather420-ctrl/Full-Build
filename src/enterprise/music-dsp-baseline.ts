import { createHash } from "node:crypto";

export const MUSIC_DSP_BASELINE = "SOLVEX_PROCEDURAL_MUSIC_DSP_V1" as const;
export const MUSIC_DSP_METHOD = "RULE_BASED_PROCEDURAL_NOT_AI" as const;

export interface ProceduralMusicRequest {
  bpm?: number;
  bars?: number;
  sampleRate?: number;
  seed?: number;
  rootMidi?: number;
}

export interface ProceduralMusicStem {
  name: "drums" | "bass" | "melody";
  format: "wav-pcm-s16le-mono";
  sampleRate: number;
  frames: number;
  sha256: string;
  bytes: Buffer;
}

export interface ProceduralMusicResult {
  engine: typeof MUSIC_DSP_BASELINE;
  method: typeof MUSIC_DSP_METHOD;
  generatedByLearnedModel: false;
  bpm: number;
  bars: number;
  sampleRate: number;
  frames: number;
  durationSeconds: number;
  master: { format: "wav-pcm-s16le-mono"; sha256: string; bytes: Buffer };
  stems: ProceduralMusicStem[];
}

function digest(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

function writeWav(samples: Float32Array, sampleRate: number): Buffer {
  const dataBytes = samples.length * 2;
  const out = Buffer.allocUnsafe(44 + dataBytes);
  out.write("RIFF", 0, "ascii");
  out.writeUInt32LE(36 + dataBytes, 4);
  out.write("WAVE", 8, "ascii");
  out.write("fmt ", 12, "ascii");
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(1, 22);
  out.writeUInt32LE(sampleRate, 24);
  out.writeUInt32LE(sampleRate * 2, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write("data", 36, "ascii");
  out.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < samples.length; i++) {
    const value = clamp(samples[i], -1, 1);
    out.writeInt16LE(Math.round(value < 0 ? value * 32768 : value * 32767), 44 + i * 2);
  }
  return out;
}

function seededRandom(seed: number): () => number {
  let state = seed >>> 0 || 0x6d2b79f5;
  return () => {
    state += 0x6d2b79f5;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function addTone(target: Float32Array, start: number, length: number, sampleRate: number,
  frequency: number, amplitude: number, decay: number, phase = 0): void {
  const end = Math.min(target.length, start + length);
  for (let i = Math.max(0, start); i < end; i++) {
    const t = (i - start) / sampleRate;
    const envelope = Math.exp(-decay * t);
    target[i] += Math.sin(2 * Math.PI * frequency * t + phase) * amplitude * envelope;
  }
}

function addKick(target: Float32Array, start: number, sampleRate: number): void {
  const length = Math.min(Math.floor(sampleRate * 0.32), target.length - start);
  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    const frequency = 42 + 95 * Math.exp(-t * 22);
    target[start + i] += Math.sin(2 * Math.PI * frequency * t) * 0.9 * Math.exp(-t * 13);
  }
}

function addNoiseHit(target: Float32Array, start: number, sampleRate: number,
  random: () => number, lengthSeconds: number, amplitude: number, decay: number): void {
  const length = Math.min(Math.floor(sampleRate * lengthSeconds), target.length - start);
  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    target[start + i] += (random() * 2 - 1) * amplitude * Math.exp(-decay * t);
  }
}

/**
 * Deterministic, offline procedural composition baseline. This is not an AI
 * model, does not separate arbitrary mixed audio, and does not claim learned
 * generation. Stems are synthesized independently before the master mix.
 */
export function renderProceduralMusic(request: ProceduralMusicRequest = {}): ProceduralMusicResult {
  const bpm = request.bpm ?? 110;
  const bars = request.bars ?? 4;
  const sampleRate = request.sampleRate ?? 22050;
  const seed = request.seed ?? 1;
  const rootMidi = request.rootMidi ?? 48;
  if (!Number.isInteger(bpm) || bpm < 60 || bpm > 180) throw new RangeError("bpm must be an integer from 60 to 180");
  if (!Number.isInteger(bars) || bars < 1 || bars > 16) throw new RangeError("bars must be an integer from 1 to 16");
  if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 48000) throw new RangeError("sampleRate must be an integer from 8000 to 48000");
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new RangeError("seed must be an unsigned 32-bit integer");
  if (!Number.isInteger(rootMidi) || rootMidi < 36 || rootMidi > 72) throw new RangeError("rootMidi must be an integer from 36 to 72");

  const beatSeconds = 60 / bpm;
  const durationSeconds = bars * 4 * beatSeconds;
  const frames = Math.ceil(durationSeconds * sampleRate);
  const drums = new Float32Array(frames);
  const bass = new Float32Array(frames);
  const melody = new Float32Array(frames);
  const random = seededRandom(seed);
  const scale = [0, 3, 5, 7, 10, 12, 15, 17];
  const beatsPerBar = 4;
  const totalBeats = bars * beatsPerBar;

  for (let beat = 0; beat < totalBeats; beat++) {
    const start = Math.round(beat * beatSeconds * sampleRate);
    if (beat % 4 === 0 || beat % 4 === 2) addKick(drums, start, sampleRate);
    if (beat % 4 === 1 || beat % 4 === 3) addNoiseHit(drums, start, sampleRate, random, 0.18, 0.23, 18);
    for (const subdivision of [0, 1, 2, 3]) {
      const hatStart = Math.round((beat + subdivision / 4) * beatSeconds * sampleRate);
      addNoiseHit(drums, hatStart, sampleRate, random, 0.035, 0.075, 95);
    }

    const chordStep = beat % 4;
    const bassMidi = rootMidi + (chordStep === 2 ? 7 : 0);
    const bassFrequency = 440 * Math.pow(2, (bassMidi - 69) / 12);
    addTone(bass, start, Math.floor(sampleRate * beatSeconds * 0.82), sampleRate, bassFrequency, 0.38, 3.8);

    if (beat % 2 === 0) {
      const note = scale[Math.floor(random() * scale.length)];
      const midi = rootMidi + 12 + note;
      const frequency = 440 * Math.pow(2, (midi - 69) / 12);
      addTone(melody, start, Math.floor(sampleRate * beatSeconds * 0.7), sampleRate, frequency, 0.25, 2.4, random() * 0.2);
    }
  }

  const master = new Float32Array(frames);
  for (let i = 0; i < frames; i++) master[i] = (drums[i] * 0.55 + bass[i] * 0.75 + melody[i] * 0.65) * 0.72;

  const stemData = [
    { name: "drums" as const, samples: drums },
    { name: "bass" as const, samples: bass },
    { name: "melody" as const, samples: melody },
  ].map(({ name, samples }) => {
    const bytes = writeWav(samples, sampleRate);
    return { name, format: "wav-pcm-s16le-mono" as const, sampleRate, frames, sha256: digest(bytes), bytes };
  });
  const masterBytes = writeWav(master, sampleRate);
  return {
    engine: MUSIC_DSP_BASELINE,
    method: MUSIC_DSP_METHOD,
    generatedByLearnedModel: false,
    bpm, bars, sampleRate, frames, durationSeconds,
    master: { format: "wav-pcm-s16le-mono", sha256: digest(masterBytes), bytes: masterBytes },
    stems: stemData,
  };
}
