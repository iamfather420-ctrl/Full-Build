import assert from "node:assert/strict";
import { createServer } from "node:http";
import express from "express";
import test from "node:test";
import daisyVoiceRouter, { resetDaisyVoiceStateForTests } from "./daisy-voice.js";
import {
  applyDaisyVoiceLexicon,
  loadDaisyCanonicalVoiceProfile,
  setDaisyVoiceSynthesizerForTests,
} from "../lib/daisy-canonical-voice.js";

function wavFixture(): Buffer {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(44100, 24);
  header.writeUInt32LE(88200, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(0, 40);
  return header;
}

async function withServer(run: (baseUrl: string) => Promise<void>): Promise<void> {
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  app.use((req, _res, next) => {
    req.isAuthenticated = function (this: typeof req) {
      return this.user != null;
    } as typeof req.isAuthenticated;
    const tenant = req.header("x-test-tenant");
    if (tenant) {
      req.user = { id: "user-1" } as typeof req.user;
      req.tenantClaims = { tenant_id: tenant, user_id: "user-1" };
    }
    next();
  });
  app.use("/api/daisy/voice", daisyVoiceRouter);
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

test("canonical Daisy voice profile loads as Supertonic F4", () => {
  const profile = loadDaisyCanonicalVoiceProfile();
  assert.equal(profile.profileId, "daisy-haminja-canonical-v1");
  assert.equal(profile.provider, "supertonic-3");
  assert.equal(profile.voiceId, "F4");
  assert.equal(profile.referenceAudio.sha256, "3aacebb3f0b3576e485478adadd98928fc35642711c01b950db95aa28c9ad7cc");
  assert.equal(applyDaisyVoiceLexicon("SOLVEX RAN", profile.lexicon), "Solvex RAN");
});

test("speak endpoint returns canonical audio and caches by text hash", async () => {
  resetDaisyVoiceStateForTests();
  let calls = 0;
  setDaisyVoiceSynthesizerForTests(async ({ profile }) => {
    calls += 1;
    assert.equal(profile.voiceId, "F4");
    return wavFixture();
  });
  try {
    await withServer(async (baseUrl) => {
      const first = await fetch(`${baseUrl}/api/daisy/voice/speak`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://www.uarefake.com",
        },
        body: JSON.stringify({ text: "Come and explore SOLVEX." }),
      });
      const firstBody = await first.json() as Record<string, unknown>;
      assert.equal(first.status, 200);
      assert.equal(firstBody.ok, true);
      assert.equal(firstBody.voiceId, "F4");
      assert.equal(firstBody.provider, "supertonic-3");
      assert.equal(firstBody.cached, false);
      assert.equal(firstBody.fallbackVoice, null);
      assert.equal(firstBody.timingsAvailable, false);
      assert.equal(typeof firstBody.audioBase64, "string");
      assert.equal(first.headers.get("access-control-allow-origin"), "https://www.uarefake.com");

      const second = await fetch(`${baseUrl}/api/daisy/voice/speak`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://www.uarefake.com",
        },
        body: JSON.stringify({ text: "Come and explore SOLVEX." }),
      });
      const secondBody = await second.json() as Record<string, unknown>;
      assert.equal(second.status, 200);
      assert.equal(secondBody.cached, true);
      assert.equal(secondBody.textSha256, firstBody.textSha256);
      assert.equal(calls, 1);
    });
  } finally {
    setDaisyVoiceSynthesizerForTests(null);
    resetDaisyVoiceStateForTests();
  }
});

test("free-plan memory returns 503 without substituting another voice", async () => {
  resetDaisyVoiceStateForTests();
  setDaisyVoiceSynthesizerForTests(null);
  const previous = process.env.DAISY_FORCE_MEMORY_LIMIT_BYTES;
  process.env.DAISY_FORCE_MEMORY_LIMIT_BYTES = String(512 * 1024 * 1024);
  try {
    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/daisy/voice/speak`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://uarefake.com",
        },
        body: JSON.stringify({ text: "Hello." }),
      });
      const body = await response.json() as Record<string, unknown>;
      assert.equal(response.status, 503);
      assert.equal(body.ok, false);
      assert.equal(body.code, "DAISY_CANONICAL_VOICE_UNAVAILABLE");
      assert.equal(body.fallbackVoice, null);
      assert.equal(body.audioBase64, null);
      assert.match(String(body.message), /DAISY_CANONICAL_VOICE_MEMORY_INSUFFICIENT/);
    });
  } finally {
    if (previous === undefined) delete process.env.DAISY_FORCE_MEMORY_LIMIT_BYTES;
    else process.env.DAISY_FORCE_MEMORY_LIMIT_BYTES = previous;
    resetDaisyVoiceStateForTests();
  }
});

test("provider failure returns an explicit error and no alternate voice", async () => {
  resetDaisyVoiceStateForTests();
  setDaisyVoiceSynthesizerForTests(async () => {
    throw new Error("SUPERTONIC_SYNTHESIS_FAILED");
  });
  try {
    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/daisy/voice/speak`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-test-tenant": "tenant-a",
        },
        body: JSON.stringify({ text: "Show the guest profile." }),
      });
      const body = await response.json() as Record<string, unknown>;
      assert.equal(response.status, 503);
      assert.equal(body.ok, false);
      assert.equal(body.code, "DAISY_CANONICAL_VOICE_UNAVAILABLE");
      assert.equal(body.fallbackVoice, null);
      assert.equal(body.audioBase64, null);
      assert.equal(JSON.stringify(body).includes("nova"), false);
    });
  } finally {
    setDaisyVoiceSynthesizerForTests(null);
    resetDaisyVoiceStateForTests();
  }
});

test("client contract and checksum-pinned weights stay on the first-party origin", async () => {
  resetDaisyVoiceStateForTests();
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { createHash } = await import("node:crypto");
  const root = mkdtempSync(join(tmpdir(), "daisy-voice-weights-"));
  mkdirSync(join(root, "onnx"));
  mkdirSync(join(root, "voice_styles"));
  const files = {
    "onnx/duration_predictor.onnx": Buffer.from("duration"),
    "onnx/text_encoder.onnx": Buffer.from("encoder"),
    "onnx/vector_estimator.onnx": Buffer.from("estimator"),
    "onnx/vocoder.onnx": Buffer.from("vocoder"),
    "onnx/tts.json": Buffer.from('{"ae":{"sample_rate":44100}}'),
    "onnx/unicode_indexer.json": Buffer.from("[0]"),
    "voice_styles/F4.json": Buffer.from('{"style_ttl":{"dims":[1,50,256],"data":[]},"style_dp":{"dims":[1,8,16],"data":[]}}'),
  };
  const manifestFiles: Record<string, string> = {};
  for (const [relative, body] of Object.entries(files)) {
    writeFileSync(join(root, relative), body);
    manifestFiles[relative] = createHash("sha256").update(body).digest("hex");
  }
  const manifestPath = join(root, "manifest.json");
  writeFileSync(manifestPath, JSON.stringify({
    schema: "solvex-interim-model-weight-manifest/v1",
    supertonic: {
      modelId: "Supertone/supertonic-3",
      revision: "test",
      cacheDirName: "supertonic3",
      files: manifestFiles,
    },
  }));
  const previousCache = process.env.SUPERTONIC_CACHE_DIR;
  const previousManifest = process.env.SOLVEX_MODEL_WEIGHT_MANIFEST;
  process.env.SUPERTONIC_CACHE_DIR = root;
  process.env.SOLVEX_MODEL_WEIGHT_MANIFEST = manifestPath;
  try {
    await withServer(async (baseUrl) => {
      const denied = await fetch(`${baseUrl}/api/daisy/voice/client`, {
        headers: { origin: "https://attacker.example" },
      });
      assert.equal(denied.status, 401);

      const contract = await fetch(`${baseUrl}/api/daisy/voice/client`, {
        headers: { origin: "https://uarefake.com" },
      });
      const body = await contract.json() as Record<string, unknown>;
      assert.equal(contract.status, 200);
      assert.equal(body.ok, true);
      assert.equal(body.voiceId, "F4");
      assert.equal(body.speed, 0.9);
      assert.equal(body.synthesis, "client-onnxruntime-web-wasm");
      assert.equal(body.browserNativeTts, false);
      assert.equal(body.weightsReady, true);
      assert.equal(body.fallbackVoice, null);

      const weight = await fetch(`${baseUrl}/api/daisy/voice/weights/voice_styles/F4.json`, {
        headers: { origin: "capacitor://localhost" },
      });
      assert.equal(weight.status, 200);
      assert.equal(weight.headers.get("x-checksum-sha256"), manifestFiles["voice_styles/F4.json"]);
      assert.equal(await weight.text(), files["voice_styles/F4.json"].toString());

      const blocked = await fetch(`${baseUrl}/api/daisy/voice/weights/onnx/not-a-model.onnx`, {
        headers: { origin: "https://uarefake.space" },
      });
      assert.equal(blocked.status, 404);

      const runtime = await fetch(`${baseUrl}/api/daisy/voice/runtime/ort.wasm.min.mjs`, {
        headers: { origin: "https://www.uarefake.space" },
      });
      assert.equal(runtime.status, 200);
      assert.match(await runtime.text(), /ONNX Runtime Web/);

      const moduleResponse = await fetch(`${baseUrl}/api/daisy/voice/client.mjs`, {
        headers: { origin: "https://uarefake.com" },
      });
      assert.equal(moduleResponse.status, 200);
      assert.match(await moduleResponse.text(), /loadDaisyCanonicalVoiceClient/);
    });
  } finally {
    if (previousCache === undefined) delete process.env.SUPERTONIC_CACHE_DIR;
    else process.env.SUPERTONIC_CACHE_DIR = previousCache;
    if (previousManifest === undefined) delete process.env.SOLVEX_MODEL_WEIGHT_MANIFEST;
    else process.env.SOLVEX_MODEL_WEIGHT_MANIFEST = previousManifest;
    rmSync(root, { recursive: true, force: true });
    resetDaisyVoiceStateForTests();
  }
});

test("unauthenticated requests from unknown origins are rejected", async () => {
  resetDaisyVoiceStateForTests();
  setDaisyVoiceSynthesizerForTests(async () => wavFixture());
  try {
    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/daisy/voice/speak`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://attacker.example",
        },
        body: JSON.stringify({ text: "Hello" }),
      });
      const body = await response.json() as Record<string, unknown>;
      assert.equal(response.status, 401);
      assert.equal(body.code, "DAISY_VOICE_AUTH_OR_ORIGIN_REQUIRED");
      assert.equal(body.fallbackVoice, null);
    });
  } finally {
    setDaisyVoiceSynthesizerForTests(null);
    resetDaisyVoiceStateForTests();
  }
});
