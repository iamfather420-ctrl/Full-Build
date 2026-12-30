import assert from "node:assert/strict";
import test from "node:test";
import {
  UnicodeProcessor,
  chunkDaisyVoiceText,
  writeDaisyVoiceWav,
} from "./daisyCanonicalVoiceClient.mjs";

test("canonical client preprocessor wraps English text for Supertonic 3", () => {
  const indexer = Array.from({ length: 70000 }, (_, index) => index);
  const processor = new UnicodeProcessor(indexer);
  const processed = processor.preprocessText("Hello", "en");
  assert.equal(processed, "<en>Hello.</en>");
  const ids = processor.encode("Hello.", "en");
  assert.equal(ids[0], "<".codePointAt(0));
  assert.ok(ids.length > 8);
});

test("canonical client writes a 44.1 kHz mono WAV header", () => {
  const wav = writeDaisyVoiceWav(new Float32Array([0, 0.5, -0.5]), 44100);
  const bytes = new Uint8Array(wav);
  assert.equal(String.fromCharCode(...bytes.slice(0, 4)), "RIFF");
  assert.equal(String.fromCharCode(...bytes.slice(8, 12)), "WAVE");
  const view = new DataView(wav);
  assert.equal(view.getUint32(24, true), 44100);
  assert.equal(view.getUint16(22, true), 1);
  assert.equal(wav.byteLength, 50);
});

test("canonical client chunks long English text at sentence boundaries", () => {
  const chunks = chunkDaisyVoiceText("One. Two. Three.", 8);
  assert.deepEqual(chunks, ["One.", "Two.", "Three."]);
});
