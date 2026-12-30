import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

test("live Kinetic, Docker, and Render manifests do not mount canned Daisy or nova TTS", () => {
  const kinetic = readFileSync(path.join(root, "artifacts/api-server/src/kinetic-server.ts"), "utf8");
  const docker = readFileSync(path.join(root, "Dockerfile.kinetic"), "utf8");
  const render = readFileSync(path.join(root, "render.yaml"), "utf8");
  const index = readFileSync(path.join(root, "artifacts/api-server/src/routes/index_native.ts"), "utf8");
  const brain = readFileSync(path.join(root, "artifacts/api-server/src/routes/brain.ts"), "utf8");
  const openai = readFileSync(path.join(root, "artifacts/api-server/src/routes/openai.ts"), "utf8");
  assert.equal(kinetic.includes("routes/brain"), false);
  assert.equal(kinetic.includes("routes/openai"), false);
  assert.equal(kinetic.includes("/api/brain"), false);
  assert.match(docker, /kinetic-server\.ts/);
  assert.match(render, /Dockerfile\.kinetic/);
  assert.equal(index.includes("brainRouter"), false);
  assert.match(brain, /CANNED_DAISY_RESPONDER_REMOVED/);
  assert.equal(brain.includes("userMsg.includes(\"paradox\")"), false);
  assert.equal(openai.includes('textToSpeech(text.slice(0, 4000), "nova"'), false);
  assert.match(openai, /NON_CANONICAL_NOVA_TTS_REMOVED/);
  assert.match(openai, /fallbackVoice: null/);
});

test("Kinetic does not serve the retired canned Daisy routes", async () => {
  process.env.KINETIC_TEST_MODE = "true";
  const { app } = await import("../kinetic-server.js");
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const base = `http://127.0.0.1:${address.port}`;
    const chat = await fetch(`${base}/api/brain/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "hello" }),
    });
    const tts = await fetch(`${base}/api/openai/conversations/1/tts`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "hello" }),
    });
    assert.equal(chat.status, 404);
    assert.equal(tts.status, 404);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
