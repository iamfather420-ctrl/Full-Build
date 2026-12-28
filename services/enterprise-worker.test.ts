import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import test from "node:test";

test("standalone worker remains blocked without dedicated identity and dispatch trust", async () => {
  const port = 20000 + Math.floor(Math.random() * 10000);
  const env = { ...process.env, PORT: String(port) };
  for (const key of [
    "SOLVEX_ENTERPRISE_WORKER_DISPATCH_ISSUER",
    "SOLVEX_ENTERPRISE_WORKER_DISPATCH_AUDIENCE",
    "SOLVEX_ENTERPRISE_SANDBOX_POLICY_SHA256",
    "SOLVEX_ENTERPRISE_WORKER_ALLOWED_PROFILES",
    "SOLVEX_ENTERPRISE_WORKER_DISPATCH_PUBLIC_KEYS",
    "SOLVEX_ENTERPRISE_WORKER_CONTROL_DATABASE_URL",
    "SOLVEX_ENTERPRISE_WORKER_DATABASE_URL",
    "SOLVEX_KINETIC_URL",
    "SOLVEX_ENTERPRISE_WORKER_ID",
    "SOLVEX_ENTERPRISE_WORKER_PROFILE",
    "SOLVEX_ENTERPRISE_WORKER_EXECUTION_TOKEN",
  ]) delete env[key];
  const child = spawn(process.execPath, ["--import", "tsx", "services/enterprise-worker.ts"], {
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  try {
    const stderr: string[] = [];
    child.stderr.on("data", chunk => stderr.push(String(chunk)));
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("worker did not start: " + stderr.join("").slice(-2000))), 10_000);
      child.once("error", error => { clearTimeout(timer); reject(error); });
      child.stdout.on("data", chunk => {
        if (String(chunk).includes("enterprise worker listening")) { clearTimeout(timer); resolve(); }
      });
      child.once("exit", code => { clearTimeout(timer); reject(new Error(`worker exited before startup: ${code}; ${stderr.join("").slice(-2000)}`)); });
    });
    const health = await fetch(`http://127.0.0.1:${port}/healthz`);
    assert.equal(health.status, 503);
    const blocked = await health.json() as { status: string; reason: string; missing: string[] };
    assert.equal(blocked.status, "blocked");
    assert.equal(blocked.reason, "WORKER_IDENTITY_OR_DISPATCH_TRUST_UNAVAILABLE");
    for (const name of [
      "SOLVEX_ENTERPRISE_WORKER_DISPATCH_ISSUER",
      "SOLVEX_ENTERPRISE_WORKER_CONTROL_DATABASE_URL",
      "SOLVEX_ENTERPRISE_WORKER_DATABASE_URL",
      "SOLVEX_KINETIC_URL",
      "SOLVEX_ENTERPRISE_WORKER_ID",
      "SOLVEX_ENTERPRISE_WORKER_PROFILE",
      "SOLVEX_ENTERPRISE_WORKER_EXECUTION_TOKEN",
    ]) assert.ok(blocked.missing.includes(name), name);
    const execute = await fetch(`http://127.0.0.1:${port}/execute`, { method: "POST", headers: { authorization: "Bearer invalid" } });
    assert.equal(execute.status, 503);
    const executeBody = await execute.json() as { state: string; missing?: string[] };
    assert.equal(executeBody.state, "WORKER_NOT_CONFIGURED");
    const artifactBuild = await fetch("http://127.0.0.1:" + port + "/build-artifact", { method: "POST", headers: { authorization: "Bearer invalid" } });
    assert.equal(artifactBuild.status, 503);
    const artifactBuildBody = await artifactBuild.json() as { state: string };
    assert.equal(artifactBuildBody.state, "WORKER_NOT_CONFIGURED");
    for (const name of [
      "SOLVEX_ENTERPRISE_WORKER_DISPATCH_ISSUER",
      "SOLVEX_ENTERPRISE_WORKER_DISPATCH_AUDIENCE",
      "SOLVEX_ENTERPRISE_SANDBOX_POLICY_SHA256",
      "SOLVEX_ENTERPRISE_WORKER_ALLOWED_PROFILES",
      "SOLVEX_ENTERPRISE_WORKER_DISPATCH_PUBLIC_KEYS",
      "SOLVEX_ENTERPRISE_WORKER_EXECUTION_TOKEN",
      "SOLVEX_ENTERPRISE_WORKER_CONTROL_DATABASE_URL",
      "SOLVEX_ENTERPRISE_WORKER_DATABASE_URL",
      "SOLVEX_KINETIC_URL",
      "SOLVEX_ENTERPRISE_WORKER_ID",
      "SOLVEX_ENTERPRISE_WORKER_PROFILE",
    ]) assert.ok(executeBody.missing?.includes(name), name);
  } finally {
    const stopped = new Promise<void>(resolve => child.once("exit", () => resolve()));
    child.kill("SIGTERM");
    await stopped;
  }
});
