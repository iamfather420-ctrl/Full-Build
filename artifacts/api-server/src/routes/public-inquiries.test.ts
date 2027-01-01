import assert from "node:assert/strict";
import { createServer } from "node:http";
import express from "express";
import test from "node:test";
import router, { validatePublicInquiry } from "./public-inquiries.js";

test("validates public business inquiry fields and rejects oversized or malformed input", () => {
  assert.deepEqual(validatePublicInquiry({
    name: "Example Company",
    email: "contact@example.com",
    inquiryType: "General business inquiry",
    message: "We would like to discuss a business opportunity.",
    website: "",
  }).email, "contact@example.com");
  assert.throws(() => validatePublicInquiry({ name: "x" }));
  assert.throws(() => validatePublicInquiry({
    name: "Example", email: "not-an-email",
    inquiryType: "General business inquiry", message: "This is a sufficiently long message.",
  }));
  assert.throws(() => validatePublicInquiry({
    name: "Example", email: "contact@example.com",
    inquiryType: "Invalid type", message: "This is a sufficiently long message.",
  }));
  assert.equal(validatePublicInquiry({
    name: "Procurement Officer", email: "procurement@example.gov",
    inquiryType: "Government procurement inquiry",
    message: "Agency procurement request for a SOLVEX software solution.", website: "",
  }).inquiryType, "Government procurement inquiry");
});

test("rejects untrusted origins and exposes no permissive CORS response", async () => {
  const app = express();
  app.use(express.json({ limit: "64kb" }));
  app.use(router);
  const server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const response = await fetch(`http://127.0.0.1:${address.port}/public/inquiries`, {
      method: "POST",
      headers: { origin: "https://attacker.example", "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(response.status, 403);
    assert.equal(response.headers.get("access-control-allow-origin"), null);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
