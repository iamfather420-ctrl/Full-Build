import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import test from "node:test";
import {
  assertVerifiedEnterpriseWorkerDispatch,
  EnterpriseWorkerDispatchRejected,
  serializeEnterpriseWorkerDispatchClaims,
  verifyEnterpriseWorkerDispatch,
  type EnterpriseWorkerDispatchClaims,
} from "./worker-boundary";

const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const publicPem = publicKey.export({ type: "spki", format: "pem" }).toString();
const now = 1_800_000_000_000;
const baseClaims: EnterpriseWorkerDispatchClaims = {
  v: 1,
  iss: "https://dispatch.solvex.example",
  aud: "solvex-enterprise-worker",
  sub: "worker-01",
  scope: "enterprise:job:execute",
  tenant_id: "tenant-a",
  job_id: "d2719d9a-4a5c-4e8c-8f83-8bfc9efbce11",
  worker_id: "worker-01",
  worker_profile: `ghcr.io/solvex/enterprise-worker@sha256:${"a".repeat(64)}`,
  execution_profile: "TENANT_ISOLATED_NO_SIDE_EFFECTS_V1",
  sandbox_policy_sha256: "c".repeat(64),
  source_sha256: "b".repeat(64),
  nonce: "n".repeat(48),
  iat: Math.floor(now / 1000),
  exp: Math.floor(now / 1000) + 120,
  kid: "dispatch-key-2026-01",
};

function tokenFor(claims: EnterpriseWorkerDispatchClaims): string {
  const payload = Buffer.from(serializeEnterpriseWorkerDispatchClaims(claims));
  return `${payload.toString("base64url")}.${sign(null, payload, privateKey).toString("base64url")}`;
}

function trust(consumed = new Set<string>()) {
  return {
    issuer: "https://dispatch.solvex.example",
    audience: "solvex-enterprise-worker",
    publicKeys: { "dispatch-key-2026-01": publicPem },
    allowedWorkerProfiles: [baseClaims.worker_profile],
    sandboxPolicySha256: "c".repeat(64),
    now: () => now,
    replayStore: {
      async consume(input: { nonceSha256: string }) {
        if (consumed.has(input.nonceSha256)) return false;
        consumed.add(input.nonceSha256);
        return true;
      },
    },
  };
}

test("accepts a correctly signed, tenant/job-bound, short-lived dispatch exactly once", async () => {
  const used = new Set<string>();
  const dispatch = await verifyEnterpriseWorkerDispatch(tokenFor(baseClaims), trust(used));
  const claims = assertVerifiedEnterpriseWorkerDispatch(dispatch);
  assert.equal(claims.tenant_id, "tenant-a");
  assert.equal(claims.job_id, baseClaims.job_id);
  assert.equal(claims.worker_id, "worker-01");
  assert.equal(claims.source_sha256, "b".repeat(64));
  await assert.rejects(
    () => verifyEnterpriseWorkerDispatch(tokenFor(baseClaims), trust(used)),
    EnterpriseWorkerDispatchRejected,
  );
});

test("rejects forged, altered, unknown-key, wrong-audience, and wrong-subject dispatches", async () => {
  const good = tokenFor(baseClaims);
  const [payload, signature] = good.split(".");
  const tamperedPayload = Buffer.from(serializeEnterpriseWorkerDispatchClaims({ ...baseClaims, tenant_id: "tenant-b" }));
  const tampered = `${tamperedPayload.toString("base64url")}.${signature}`;
  await assert.rejects(() => verifyEnterpriseWorkerDispatch(tampered, trust()), /signature/);
  await assert.rejects(() => verifyEnterpriseWorkerDispatch(`${payload}.${"A".repeat(86)}`, trust()), /signature/);
  await assert.rejects(
    () => verifyEnterpriseWorkerDispatch(tokenFor({ ...baseClaims, kid: "untrusted-key" }), trust()),
    /key identifier/,
  );
  await assert.rejects(
    () => verifyEnterpriseWorkerDispatch(tokenFor({ ...baseClaims, aud: "other-worker" }), trust()),
    /issuer or audience/,
  );
  await assert.rejects(
    () => verifyEnterpriseWorkerDispatch(tokenFor({ ...baseClaims, worker_profile: `ghcr.io/evil/worker@sha256:${"d".repeat(64)}` }), trust()),
    /allowlist/,
  );
  await assert.rejects(
    () => verifyEnterpriseWorkerDispatch(tokenFor({ ...baseClaims, sandbox_policy_sha256: "d".repeat(64) }), trust()),
    /sandbox policy digest/,
  );
  await assert.rejects(
    () => verifyEnterpriseWorkerDispatch(tokenFor({ ...baseClaims, sub: "different-worker" }), trust()),
    /subject/,
  );
});

test("rejects expired, future, and overlong dispatches", async () => {
  await assert.rejects(
    () => verifyEnterpriseWorkerDispatch(tokenFor({ ...baseClaims, exp: baseClaims.iat }), trust()),
    /expired/,
  );
  await assert.rejects(
    () => verifyEnterpriseWorkerDispatch(tokenFor({ ...baseClaims, iat: baseClaims.iat + 120 }), trust()),
    /not yet valid/,
  );
  await assert.rejects(
    () => verifyEnterpriseWorkerDispatch(tokenFor({ ...baseClaims, exp: baseClaims.iat + 301 }), trust()),
    /maximum lifetime/,
  );
});

test("logs only safe SQLSTATE diagnostics when replay storage fails", async () => {
  const originalError = console.error;
  let captured: Parameters<typeof console.error> | undefined;
  console.error = (...args: Parameters<typeof console.error>) => { captured = args; };
  try {
    const databaseFailure = Object.assign(new Error("postgres://sensitive-connection-string must never be logged"), {
      code: "42501",
    });
    const unavailable = {
      ...trust(),
      replayStore: { async consume() { throw databaseFailure; } },
    };
    await assert.rejects(
      () => verifyEnterpriseWorkerDispatch(tokenFor(baseClaims), unavailable),
      /replay store is unavailable/,
    );
    assert.ok(captured);
    assert.equal(captured[0], "[SOLVEX-ENTERPRISE-WORKER] replay store operation failed");
    const diagnostic = captured[1] as Record<string, unknown>;
    assert.equal(diagnostic.failure_stage, "DISPATCH_REPLAY_STORE");
    assert.equal(diagnostic.error_name, "Error");
    assert.equal(diagnostic.sqlstate, "42501");
    assert.equal("error_message" in diagnostic, false);
    assert.doesNotMatch(JSON.stringify(captured), /sensitive-connection-string/);
  } finally {
    console.error = originalError;
  }
});

test("fails closed when replay storage is unavailable or refuses the nonce", async () => {
  const unavailable = {
    ...trust(),
    replayStore: { async consume() { throw new Error("database unavailable"); } },
  };
  await assert.rejects(
    () => verifyEnterpriseWorkerDispatch(tokenFor(baseClaims), unavailable),
    /replay store is unavailable/,
  );
  const refused = {
    ...trust(),
    replayStore: { async consume() { return false; } },
  };
  await assert.rejects(
    () => verifyEnterpriseWorkerDispatch(tokenFor(baseClaims), refused),
    /already used/,
  );
});

test("rejects caller-constructed dispatch objects without the private verification brand", () => {
  assert.throws(
    () => assertVerifiedEnterpriseWorkerDispatch({ claims: baseClaims }),
    /cryptographically verified/,
  );
  assert.throws(
    () => assertVerifiedEnterpriseWorkerDispatch(null),
    /cryptographically verified/,
  );
});
