#!/usr/bin/env node
/**
 * Fail-closed guard: payments must remain disabled in enterprise HTTP surface.
 * Scans src/enterprise/http.ts for payments_enabled literals and forbidden live processors.
 * Exit 0 only when every payments_enabled is false and no live processor is wired.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const http = readFileSync(join(root, "src/enterprise/http.ts"), "utf8");
const mesh = readFileSync(join(root, "src/enterprise/business-node-mesh.ts"), "utf8");
const pipeline = readFileSync(join(root, "src/enterprise/pipeline.ts"), "utf8");

const sources = [
  ["http.ts", http],
  ["business-node-mesh.ts", mesh],
  ["pipeline.ts", pipeline],
];

let failed = 0;
for (const [name, src] of sources) {
  const enabledTrue = [...src.matchAll(/payments_enabled\s*:\s*true/g)];
  if (enabledTrue.length) {
    console.log(`[FAIL] ${name}: payments_enabled: true appears ${enabledTrue.length} time(s)`);
    failed++;
  } else {
    const falses = [...src.matchAll(/payments_enabled\s*:\s*false/g)];
    console.log(`[PASS] ${name}: payments_enabled: false x${falses.length}`);
  }
  for (const bad of ["stripe.checkout", "paypal.orders", "createPaymentIntent", "chargeCard"]) {
    if (src.includes(bad)) {
      console.log(`[FAIL] ${name}: forbidden live processor marker "${bad}"`);
      failed++;
    }
  }
}

const catalog = readFileSync(join(root, "src/enterprise/marketplace-catalog.ts"), "utf8");
if (/stripe|paypal|charge/i.test(catalog) && /payments_enabled:\s*true/.test(catalog)) {
  console.log("[FAIL] marketplace-catalog wires live payments");
  failed++;
} else {
  console.log("[PASS] marketplace-catalog has no live payment enablement");
}

if (failed) {
  console.log(`\nFAIL: ${failed}`);
  process.exit(1);
}
console.log("\nPASS: payments remain disabled across enterprise surface");
process.exit(0);
