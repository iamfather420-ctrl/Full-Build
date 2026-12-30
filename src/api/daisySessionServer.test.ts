import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createConnection } from "node:net";
import test from "node:test";
import express from "express";
import {
  attachDaisySessionServer,
  resetDaisySessionsForTests,
  setDaisySessionInferenceForTests,
  setDaisySessionPrincipalResolverForTests,
} from "./daisySessionServer.js";
import { encodeClientTextFrame } from "./daisyFirstPartyWebSocket.js";
import { setDaisyVoiceSynthesizerForTests } from "../../artifacts/api-server/src/lib/daisy-canonical-voice.js";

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

function decodeServerFrames(buffer: Buffer): { frames: string[]; rest: Buffer } {
  const frames: string[] = [];
  let offset = 0;
  while (buffer.length - offset >= 2) {
    const lengthByte = buffer[offset + 1] & 0x7f;
    let header = 2;
    let length = lengthByte;
    if (lengthByte === 126) {
      if (buffer.length - offset < 4) break;
      length = buffer.readUInt16BE(offset + 2);
      header = 4;
    } else if (lengthByte === 127) {
      if (buffer.length - offset < 10) break;
      length = Number(buffer.readBigUInt64BE(offset + 2));
      header = 10;
    }
    if (buffer.length - offset < header + length) break;
    frames.push(buffer.subarray(offset + header, offset + header + length).toString("utf8"));
    offset += header + length;
  }
  return { frames, rest: buffer.subarray(offset) };
}

async function withSessionServer(run: (port: number) => Promise<void>): Promise<void> {
  const app = express();
  const server = createServer(app);
  attachDaisySessionServer(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    await run(address.port);
  } finally {
    resetDaisySessionsForTests();
    setDaisySessionInferenceForTests(null);
    setDaisySessionPrincipalResolverForTests(null);
    setDaisyVoiceSynthesizerForTests(null);
    server.closeAllConnections?.();
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

function connectSession(port: number, headers: Record<string, string>, path = "/api/daisy/session"): Promise<{
  socket: ReturnType<typeof createConnection>;
  frames: Record<string, unknown>[];
  send: (value: unknown) => void;
  close: () => void;
}> {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host: "127.0.0.1", port }, () => {
      const key = Buffer.from("daisy-session-test-key").toString("base64");
      const lines = [
        `GET ${path} HTTP/1.1`,
        `Host: 127.0.0.1:${port}`,
        "Upgrade: websocket",
        "Connection: Upgrade",
        `Sec-WebSocket-Key: ${key}`,
        "Sec-WebSocket-Version: 13",
        ...Object.entries(headers).map(([name, value]) => `${name}: ${value}`),
        "",
        "",
      ];
      socket.write(lines.join("\r\n"));
    });
    let buffer = Buffer.alloc(0);
    let upgraded = false;
    const frames: Record<string, unknown>[] = [];
    const api = {
      socket,
      frames,
      send(value: unknown) {
        socket.write(encodeClientTextFrame(JSON.stringify(value)));
      },
      close() {
        socket.destroy();
      },
    };
    socket.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (!upgraded) {
        const split = buffer.indexOf("\r\n\r\n");
        if (split < 0) return;
        const head = buffer.subarray(0, split).toString("utf8");
        buffer = buffer.subarray(split + 4);
        if (!head.includes("101")) {
          reject(new Error(head));
          socket.end();
          return;
        }
        upgraded = true;
        resolve(api);
      }
      const decoded = decodeServerFrames(buffer);
      buffer = Buffer.from(decoded.rest);
      for (const frame of decoded.frames) {
        try {
          frames.push(JSON.parse(frame) as Record<string, unknown>);
        } catch {
          // Ignore non-JSON control frames.
        }
      }
    });
    socket.on("error", reject);
    setTimeout(() => reject(new Error("session connect timeout")), 2500);
  });
}

async function waitFor(frames: Record<string, unknown>[], predicate: (frame: Record<string, unknown>) => boolean, timeoutMs = 2000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const found = frames.find(predicate);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  throw new Error(`Timed out waiting for frame. Saw: ${JSON.stringify(frames)}`);
}

test("unauthorized origin cannot open a Daisy session", async () => {
  await withSessionServer(async (port) => {
    await assert.rejects(
      () => connectSession(port, { Origin: "https://attacker.example" }),
      /ORIGIN_NOT_ALLOWED|403/,
    );
  });
});

test("session state moves idle to listening, and public scope cannot run tenant actions", async () => {
  await withSessionServer(async (port) => {
    const client = await connectSession(port, { Origin: "https://uarefake.com" });
    const hello = await waitFor(client.frames, (frame) => frame.type === "session");
    assert.equal(hello.protocol, "daisy-session/v1");
    assert.equal(hello.scope, "PUBLIC_GUIDE");
    assert.equal(hello.state, "IDLE");
    assert.equal(hello.asr, "NONE");
    assert.equal(hello.presenceAuthorizes, false);
    client.send({ type: "listen" });
    const listening = await waitFor(client.frames, (frame) => frame.type === "state" && frame.state === "LISTENING");
    assert.equal(listening.state, "LISTENING");
    client.send({ type: "action", action: "submit_problem", title: "Nope", description: "Public visitors cannot submit problems to Kinetic.", customerConfirmed: true });
    const denied = await waitFor(client.frames, (frame) => frame.type === "error" && frame.code === "AUTHENTICATED_TENANT_REQUIRED");
    assert.equal(denied.code, "AUTHENTICATED_TENANT_REQUIRED");
    client.close();
  });
});

test("prompt streams sequenced audio chunks and interrupt cancels remaining work", async () => {
  setDaisySessionInferenceForTests(async ({ signal }) => {
    await new Promise((resolve) => setTimeout(resolve, 80));
    if (signal?.aborted) return { result: { status: "CANCELLED", code: "CANCELLED" } };
    return { result: { status: "OK", text: "SOLVEX is the Infinite Space Solution Engine. Sign in to continue." } };
  });
  setDaisyVoiceSynthesizerForTests(async () => wavFixture());
  setDaisySessionPrincipalResolverForTests(() => ({ tenantId: "tenant-a", userId: "user-a" }));
  await withSessionServer(async (port) => {
    const client = await connectSession(port, { Origin: "https://uarefake.space" });
    await waitFor(client.frames, (frame) => frame.type === "session");
    client.send({ type: "prompt", text: "What is SOLVEX?" });
    await waitFor(client.frames, (frame) => frame.type === "state" && frame.state === "PROCESSING");
    const text = await waitFor(client.frames, (frame) => frame.type === "text");
    assert.match(String(text.text), /SOLVEX/);
    const firstChunk = await waitFor(client.frames, (frame) => frame.type === "audio_chunk");
    assert.equal(firstChunk.sequence, 1);
    const secondChunk = await waitFor(client.frames, (frame) => frame.type === "audio_chunk" && frame.sequence === 2);
    assert.equal(secondChunk.sequence, 2);
    await waitFor(client.frames, (frame) => frame.type === "turn_handoff");
    await waitFor(client.frames, (frame) => frame.type === "state" && frame.state === "WAITING_FOR_USER");
    client.send({ type: "interrupt" });
    await waitFor(client.frames, (frame) => frame.type === "interrupted");
    const listening = await waitFor(client.frames, (frame) => frame.type === "state" && frame.state === "LISTENING");
    assert.equal(listening.state, "LISTENING");
    client.close();
  });
});

test("interrupt aborts in-flight inference before a reply is fabricated", async () => {
  let aborted = false;
  setDaisySessionInferenceForTests(async ({ signal }) => {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 400);
      signal?.addEventListener("abort", () => {
        aborted = true;
        clearTimeout(timer);
        resolve();
      });
    });
    if (signal?.aborted) return { result: { status: "CANCELLED", code: "CANCELLED" } };
    return { result: { status: "OK", text: "This reply must not be delivered after interrupt." } };
  });
  setDaisySessionPrincipalResolverForTests(() => ({ tenantId: "tenant-a", userId: "user-a" }));
  await withSessionServer(async (port) => {
    const client = await connectSession(port, { Origin: "capacitor://localhost" });
    await waitFor(client.frames, (frame) => frame.type === "session");
    client.send({ type: "prompt", text: "Hold on." });
    await waitFor(client.frames, (frame) => frame.type === "state" && frame.state === "PROCESSING");
    client.send({ type: "interrupt" });
    await waitFor(client.frames, (frame) => frame.type === "interrupted");
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal(aborted, true);
    assert.equal(client.frames.some((frame) => frame.type === "text"), false);
    client.close();
  });
});

test("reconnect resumes the same session id for the same tenant", async () => {
  setDaisySessionPrincipalResolverForTests((req) => {
    const tenant = String(req.headers["x-test-tenant"] ?? "");
    return tenant ? { tenantId: tenant, userId: "user-a" } : null;
  });
  await withSessionServer(async (port) => {
    const first = await connectSession(port, { Origin: "https://uarefake.space", "X-Test-Tenant": "tenant-a" });
    const hello = await waitFor(first.frames, (frame) => frame.type === "session");
    const sessionId = String(hello.sessionId);
    first.close();
    const resumed = await connectSession(
      port,
      { Origin: "https://uarefake.space", "X-Test-Tenant": "tenant-a" },
      `/api/daisy/session?sessionId=${sessionId}`,
    );
    const again = await waitFor(resumed.frames, (frame) => frame.type === "session");
    assert.equal(again.sessionId, sessionId);
    assert.equal(again.resumed, true);
    resumed.close();
    await assert.rejects(
      () => connectSession(
        port,
        { Origin: "https://uarefake.space", "X-Test-Tenant": "tenant-b" },
        `/api/daisy/session?sessionId=${sessionId}`,
      ),
      /SESSION_RESUME_REJECTED|401/,
    );
  });
});

test("client conversation states and coarse presence are acknowledged without granting authorization", async () => {
  await withSessionServer(async (port) => {
    const client = await connectSession(port, { Origin: "https://uarefake.com" });
    await waitFor(client.frames, (frame) => frame.type === "session");
    client.send({ protocol: "daisy-session/v1", type: "client_state", state: "PRESENCE_DETECTED" });
    const stateAck = await waitFor(client.frames, (frame) => frame.type === "client_state_ack");
    assert.equal(stateAck.state, "PRESENCE_DETECTED");
    assert.equal(stateAck.authorizationChanged, false);

    client.send({
      protocol: "daisy-session/v1",
      type: "presence",
      present: true,
      trackCount: 2,
      confidence: 0.77,
    });
    const presenceAck = await waitFor(client.frames, (frame) => frame.type === "presence_ack");
    assert.equal(presenceAck.present, true);
    assert.equal(presenceAck.trackCount, 2);
    assert.equal(presenceAck.authorizationChanged, false);

    client.send({
      protocol: "daisy-session/v1",
      type: "presence",
      present: true,
      trackCount: 1,
      confidence: 0.9,
      landmarks: [{ x: 0.1, y: 0.2 }],
    });
    const rejected = await waitFor(client.frames, (frame) => frame.type === "error" && frame.code === "PRESENCE_BIOMETRIC_REJECTED");
    assert.equal(rejected.code, "PRESENCE_BIOMETRIC_REJECTED");

    client.send({ protocol: "daisy-session/v1", type: "action", action: "submit_problem", title: "Nope", description: "Presence must not authorize a public problem submission.", customerConfirmed: true });
    const denied = await waitFor(client.frames, (frame) => frame.type === "error" && frame.code === "AUTHENTICATED_TENANT_REQUIRED");
    assert.equal(denied.code, "AUTHENTICATED_TENANT_REQUIRED");

    client.send({ protocol: "daisy-session/v1", type: "diagnostics" });
    const diagnostics = await waitFor(client.frames, (frame) => frame.type === "diagnostics");
    assert.equal(diagnostics.presenceAuthorizes, false);
    assert.equal((diagnostics.presence as { trackCount?: number } | null)?.trackCount, 2);
    assert.equal(JSON.stringify(diagnostics).includes("landmarks"), false);
    client.close();
  });
});

test("text turn alias submits a client transcript and unsupported protocol is rejected", async () => {
  setDaisySessionInferenceForTests(async () => ({
    result: { status: "OK", text: "SOLVEX is the Infinite Space Solution Engine." },
  }));
  setDaisyVoiceSynthesizerForTests(async () => wavFixture());
  await withSessionServer(async (port) => {
    const client = await connectSession(port, { Origin: "https://uarefake.com" });
    await waitFor(client.frames, (frame) => frame.type === "session");
    client.send({ protocol: "daisy-session/v0", type: "prompt", text: "Hello" });
    const unsupported = await waitFor(client.frames, (frame) => frame.type === "error" && frame.code === "UNSUPPORTED_PROTOCOL");
    assert.equal(unsupported.code, "UNSUPPORTED_PROTOCOL");
    client.send({ protocol: "daisy-session/v1", type: "turn", text: "What is SOLVEX?" });
    const text = await waitFor(client.frames, (frame) => frame.type === "text");
    assert.match(String(text.text), /SOLVEX/);
    client.close();
  });
});
