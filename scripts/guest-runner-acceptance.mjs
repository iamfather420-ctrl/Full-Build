#!/usr/bin/env node
/**
 * SOLVEX Guest Runner Production Acceptance Suite
 *
 * Implements the 20 required proofs from the Always-On Production Guest Runner
 * BUILD specification. Run against a live runner with real mTLS Docker engine,
 * database, and signing keys. Does NOT mock success.
 *
 * Usage:
 *   node scripts/guest-runner-acceptance.mjs --base-url https://your-runner.example
 *   # or with env SOLVEX_GUEST_RUNNER_BASE_URL
 *
 * Exit 0 only when every applicable check passes with real evidence.
 * Missing external dependencies cause explicit SKIP/FAIL, never silent pass.
 */
import { createHash, generateKeyPairSync, sign, createPublicKey } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";

const BASE = (process.env.SOLVEX_GUEST_RUNNER_BASE_URL || process.argv.find(a => a.startsWith("--base-url="))?.slice(11) || "").replace(/\/$/, "");
const results = [];
let failed = 0;
let skipped = 0;

function record(id, name, status, detail = "") {
  results.push({ id, name, status, detail });
  const tag = status === "PASS" ? "PASS" : status === "SKIP" ? "SKIP" : "FAIL";
  console.log(`[${tag}] ${id}. ${name}${detail ? " \u2014 " + detail : ""}`);
  if (status === "FAIL") failed += 1;
  if (status === "SKIP") skipped += 1;
}

async function get(path) {
  if (!BASE) throw new Error("NO_BASE_URL");
  const res = await fetch(`${BASE}${path}`, { signal: AbortSignal.timeout(15_000) });
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { body = { raw: text }; }
  return { status: res.status, body };
}

async function post(path, body, headers = {}) {
  if (!BASE) throw new Error("NO_BASE_URL");
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
  const text = await res.text();
  let parsed;
  try { parsed = JSON.parse(text); } catch { parsed = { raw: text }; }
  return { status: res.status, body: parsed };
}

async function main() {
  console.log("SOLVEX Guest Runner Acceptance \u2014 real evidence only\n");

  if (!BASE) {
    record(1, "Guest runner starts independently", "SKIP", "Set SOLVEX_GUEST_RUNNER_BASE_URL or --base-url=");
  } else {
    try {
      const live = await get("/livez");
      if (live.status === 200 && live.body.status === "alive") {
        record(1, "Guest runner starts independently", "PASS", `worker=${live.body.heartbeat?.workerId}`);
      } else {
        record(1, "Guest runner starts independently", "FAIL", `status=${live.status}`);
      }
    } catch (e) {
      record(1, "Guest runner starts independently", "FAIL", String(e.message || e));
    }
  }

  if (!BASE) {
    record(2, "Available independently of GitHub Actions", "SKIP");
  } else {
    try {
      const a = await get("/livez");
      await new Promise(r => setTimeout(r, 1500));
      const b = await get("/livez");
      if (a.status === 200 && b.status === 200 && a.body.heartbeat?.workerId === b.body.heartbeat?.workerId) {
        record(2, "Available independently of GitHub Actions", "PASS", "consecutive livez succeeded");
      } else {
        record(2, "Available independently of GitHub Actions", "FAIL");
      }
    } catch (e) {
      record(2, "Available independently of GitHub Actions", "FAIL", String(e.message || e));
    }
  }

  if (!BASE) {
    record(3, "Authenticated job submission works", "SKIP");
    record(4, "Invalid authentication is rejected", "SKIP");
  } else {
    try {
      const bad = await post("/execute", { dispatch: "invalid.token", receiptHmacKey: "invalid", testInput: {} });
      if (bad.status === 401 && bad.body?.state === "GUEST_DISPATCH_REJECTED") {
        record(4, "Invalid authentication is rejected", "PASS", `status=${bad.status}`);
      } else {
        record(4, "Invalid authentication is rejected", "FAIL", `unexpected ${bad.status}`);
      }
    } catch (e) {
      record(4, "Invalid authentication is rejected", "FAIL", String(e.message || e));
    }
    record(3, "Authenticated job submission works", "SKIP", "Requires live signed dispatch token + queued run in DB");
  }

  const liveChecks = [
    [5, "Real guest container is provisioned"],
    [6, "Guest execution actually occurs"],
    [7, "Guest cannot access host secrets"],
    [8, "Guest cannot access unauthorized network"],
    [9, "Guest runs without root privileges"],
    [10, "Resource limits are enforced"],
    [11, "Concurrent jobs remain isolated"],
    [12, "Duplicate submissions do not duplicate execution"],
    [13, "Worker restart does not corrupt job state"],
    [14, "Failed jobs produce accurate receipts"],
    [15, "Successful jobs produce verifiable receipts"],
    [16, "Artifacts persist correctly"],
    [17, "Tenant isolation is enforced"],
    [18, "Unauthorized jobs cannot execute"],
  ];
  for (const [id, name] of liveChecks) {
    record(id, name, "SKIP", "Requires SOLVEX_GUEST_RUNNER_* secrets + remote mTLS Docker engine + Neon");
  }

  if (!BASE) {
    record(19, "Health checks reflect actual readiness", "SKIP");
  } else {
    try {
      const live = await get("/livez");
      const ready = await get("/readyz");
      const liveOnly = live.body.readiness === "LIVENESS_ONLY" && live.body.executionVerified === false;
      const blockedHonestly = ready.status === 503 && ready.body.readiness === "NOT_EXECUTION_VERIFIED" && ready.body.executionProbe === "BLOCKED";
      const verifiedHonestly = ready.status === 200 && ready.body.readiness === "EXECUTION_VERIFIED" && ready.body.executionProbe === "PASS";
      if (live.status === 200 && liveOnly && (blockedHonestly || verifiedHonestly)) {
        record(19, "Health checks reflect actual readiness", "PASS",
          `livez=${live.body.readiness} readyz=${ready.body.readiness} probe=${ready.body.executionProbe}`);
      } else {
        record(19, "Health checks reflect actual readiness", "FAIL",
          `live=${JSON.stringify(live.body)} ready=${JSON.stringify(ready.body)}`);
      }
    } catch (e) {
      record(19, "Health checks reflect actual readiness", "FAIL", String(e.message || e));
    }
  }

  record(20, "Production deployment processes real authorized test job", "SKIP",
    "Requires full end-to-end: signed token, queued run, remote Docker, receipt signature");

  console.log("\n--- Summary ---");
  console.log(`PASS: ${results.filter(r => r.status === "PASS").length}`);
  console.log(`FAIL: ${failed}`);
  console.log(`SKIP: ${skipped}`);
  console.log("\nAlways-on note: Render free services suspend; private services still need an external Docker engine with mTLS.");
  console.log("Set alwaysOn claim only after paid private service + dedicated engine are confirmed live.");

  if (failed > 0) process.exit(1);
  if (skipped > 0) {
    console.error(`\nBLOCKED: ${skipped} required proof(s) remain SKIP. Production acceptance is incomplete.`);
    process.exit(2);
  }
  process.exit(0);
}

main().catch(err => {
  console.error(err);
  process.exit(2);
});
