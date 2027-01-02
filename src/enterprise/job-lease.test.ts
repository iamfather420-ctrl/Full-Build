import { test } from "node:test";
import assert from "node:assert/strict";
import { InMemoryJobLeaseStore, leaseExpired, leaseIsCurrent, startJobHeartbeat, JOB_HEARTBEAT_INTERVAL_MS, JOB_LEASE_TTL_SECONDS } from "./job-lease.js";
// Labelled in-memory double tests; not production/DB proof.
test("heartbeat interval well under TTL", () => assert.ok(JOB_HEARTBEAT_INTERVAL_MS < JOB_LEASE_TTL_SECONDS * 1000 / 2));
test("acquire increments fencing token monotonically", () => {
  const s = new InMemoryJobLeaseStore(); s.seed("j");
  assert.equal(s.acquire("j", "w1", 0), 1);
  assert.equal(s.acquire("j", "w1", 1000), 2);
});
test("second worker cannot acquire unexpired lease", () => {
  const s = new InMemoryJobLeaseStore(); s.seed("j"); s.acquire("j", "w1", 0);
  assert.equal(s.acquire("j", "w2", 1000), null);
});
test("renew extends; stale token rejected", () => {
  const s = new InMemoryJobLeaseStore(); s.seed("j"); const t = s.acquire("j", "w1", 0)!;
  assert.equal(s.renew("j", "w1", t, 60_000), true);
  assert.equal(s.renew("j", "w1", t - 1, 61_000), false);
  assert.equal(s.renew("j", "w2", t, 61_000), false);
});
test("expired lease: renew fails, other worker acquires with higher token", () => {
  const s = new InMemoryJobLeaseStore(); s.seed("j"); const t = s.acquire("j", "w1", 0, 10)!;
  assert.equal(s.renew("j", "w1", t, 11_000), false);
  const t2 = s.acquire("j", "w2", 11_000)!; assert.ok(t2 > t);
  assert.equal(leaseIsCurrent(s.get("j")!, "w1", t, 11_000), false);
});
test("reaper BLOCKs expired, bumps token, leaves live jobs", () => {
  const s = new InMemoryJobLeaseStore(); s.seed("a"); s.seed("b");
  s.acquire("a", "w1", 0, 10); s.acquire("b", "w1", 0, 10_000);
  assert.deepEqual(s.reapExpired(11_000), ["a"]);
  assert.equal(s.get("a")!.status, "BLOCKED"); assert.equal(s.get("b")!.status, "RUNNING");
  assert.equal(s.renew("a", "w1", 1, 11_000), false);
});
test("NULL lease/heartbeat/started falls back to created+1h", () => {
  const base = { status: "RUNNING", leaseOwner: null, leaseExpiresAtMs: null, fencingToken: 0, createdAtMs: 0 };
  assert.equal(leaseExpired(base, 59 * 60_000), false);
  assert.equal(leaseExpired(base, 61 * 60_000), true);
  assert.equal(leaseExpired({ ...base, status: "BLOCKED" }, 999 * 60_000), false);
});
test("heartbeat loop reports fencing loss once", async () => {
  let lost = 0;
  const h = startJobHeartbeat({ renew: async () => false, intervalMs: 5, onLost: () => lost++ });
  await new Promise(r => setTimeout(r, 30)); h.stop();
  assert.equal(lost, 1); assert.equal(h.lost(), true);
});
test("heartbeat stops after loss and after repeated renew errors", async () => {
  let calls = 0;
  const h = startJobHeartbeat({ renew: async () => { calls++; throw new Error("db down"); }, intervalMs: 5 });
  await new Promise(r => setTimeout(r, 60));
  assert.equal(h.lost(), true); assert.ok(calls >= 3 && calls <= 5, String(calls));
});
test("A loses lease, B acquires, A renew/write-predicate fails, B current", () => {
  const s = new InMemoryJobLeaseStore(); s.seed("j");
  const tA = s.acquire("j", "A", 0, 10)!;
  const tB = s.acquire("j", "B", 11_000)!;
  assert.ok(tB > tA);
  assert.equal(s.renew("j", "A", tA, 11_000), false);
  assert.equal(leaseIsCurrent(s.get("j")!, "A", tA, 11_000), false);
  assert.equal(leaseIsCurrent(s.get("j")!, "B", tB, 11_000), true);
  assert.equal(s.renew("j", "B", tB, 12_000), true);
});
