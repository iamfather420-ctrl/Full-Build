#!/usr/bin/env node
/** Rebuild services/guest-test-runner.ts from base64 parts (recovery after placeholder corruption). */
const fs = require("fs");
const path = require("path");
const dir = path.join(__dirname, "guest-test-runner.restore");
const parts = fs.readdirSync(dir).filter((f) => f.endsWith(".b64")).sort();
if (!parts.length) throw new Error("no restore parts");
const b64 = parts.map((f) => fs.readFileSync(path.join(dir, f), "utf8")).join("");
const content = Buffer.from(b64, "base64").toString("utf8");
if (!content.includes("IsolatedExecutionSandbox") || !content.includes("SOLVEX_ENTERPRISE_SANDBOX_POLICY_SHA256")) {
  throw new Error("restore failed integrity check");
}
fs.writeFileSync(path.join(__dirname, "guest-test-runner.ts"), content);
console.log("restored", content.length, "bytes to services/guest-test-runner.ts");
