import assert from "node:assert/strict";
import test from "node:test";
import { resolveKineticBaseUrl } from "./_kinetic-proxy.js";

test("accepts only the configured first-party Render Kinetic host", () => {
  const resolved = resolveKineticBaseUrl({
    SOLVEX_KINETIC_URL: "https://solvex-kinetic-120-clone.onrender.com",
  });
  assert.equal(resolved?.origin, "https://solvex-kinetic-120-clone.onrender.com");
});

test("rejects untrusted or malformed upstream URLs", () => {
  for (const value of [
    "",
    "http://solvex-kinetic-120-clone.onrender.com",
    "https://attacker.example",
    "https://user:pass@solvex-kinetic-120-clone.onrender.com",
    "https://solvex-kinetic-120-clone.onrender.com/other",
    "https://solvex-kinetic-120-clone.onrender.com/?override=1",
  ]) {
    assert.equal(resolveKineticBaseUrl({ SOLVEX_KINETIC_URL: value }), null, value);
  }
});
