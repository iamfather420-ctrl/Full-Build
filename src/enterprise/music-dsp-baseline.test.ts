import assert from "node:assert/strict";
import testCase from "node:test";
import { MUSIC_DSP_BASELINE, MUSIC_DSP_METHOD, renderProceduralMusic } from "./music-dsp-baseline.js";

testCase("procedural music baseline emits deterministic WAV master and independent stems", () => {
  const a = renderProceduralMusic({ bpm: 100, bars: 2, sampleRate: 8000, seed: 42 });
  const b = renderProceduralMusic({ bpm: 100, bars: 2, sampleRate: 8000, seed: 42 });
  assert.equal(a.engine, MUSIC_DSP_BASELINE);
  assert.equal(a.method, MUSIC_DSP_METHOD);
  assert.equal(a.generatedByLearnedModel, false);
  assert.equal(a.master.sha256, b.master.sha256);
  assert.equal(a.master.bytes.subarray(0, 4).toString("ascii"), "RIFF");
  assert.equal(a.master.bytes.subarray(8, 12).toString("ascii"), "WAVE");
  assert.equal(a.master.bytes.readUInt32LE(40), a.frames * 2);
  assert.deepEqual(a.stems.map(s => s.name), ["drums", "bass", "melody"]);
  assert.ok(a.stems.every(s => s.sha256.length === 64 && s.bytes.subarray(0, 4).toString("ascii") === "RIFF"));
  assert.notEqual(a.stems[0].sha256, a.stems[1].sha256);
});

testCase("procedural music baseline rejects out-of-contract render requests", () => {
  assert.throws(() => renderProceduralMusic({ bpm: 200 }), /bpm/);
  assert.throws(() => renderProceduralMusic({ bars: 17 }), /bars/);
  assert.throws(() => renderProceduralMusic({ sampleRate: 4000 }), /sampleRate/);
  assert.throws(() => renderProceduralMusic({ seed: -1 }), /seed/);
});
