import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import test from "node:test";

function request(port: number, path: string, method = "GET", headers: Record<string, string> = {}) {
  return fetch(`http://127.0.0.1:${port}${path}`, { method, headers });
}

test("standalone worker remains blocked without dedicated identity and dispatch trust", async () => {
  const port = 19000 + Math.floor(Math.random() * 500);
  const child = spawn("./node_modules/.bin/tsx", ["services/enterprise-worker.ts"], {
    env: { ...process.env, PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("worker did not start")), 5_000);
      child.stdout.on("data", chunk => {
        if (String(chunk).includes("enterprise worker listening")) {
          clearTimeout(timer);
          resolve();
        }
      });
      child.once("exit", code => reject(new Error(`worker exited before startup: ${code}`)));
    });
    const health = await request(port, "/healthz");
    assert.equal(health.status, 503);
    assert.deepEqual(await health.json(), {
      status: "blocked",
      reason: "WORKER_IDENTITY_OR_DISPATCH_TRUST_UNAVAILABLE",
    });
    const execute = await request(port, "/execute", "POST", { authorization: "Bearer invalid" });
    assert.equal(execute.status, 503);
    assert.deepEqual(await execute.json(), { state: "WORKER_NOT_CONFIGURED" });
  } finally {
    const stopped = new Promise<void>(resolve => child.once("exit", () => resolve()));
    child.kill("SIGTERM");
    await stopped;
  }
});
