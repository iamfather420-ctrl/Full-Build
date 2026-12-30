import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { advanceMarketplaceLifecycle } from "../src/enterprise/marketplace-lifecycle.js";
import { resetMarketplaceLifecycleStore } from "../src/enterprise/marketplace-lifecycle-store.js";
import { loadMarketplaceAdmissionPolicy } from "../src/enterprise/marketplace-admission-policy.js";
import { loadMarketplacePricingPolicy } from "../src/enterprise/marketplace-pricing-policy.js";
import { computeMarketplacePrice, measurePricingInputs } from "../src/enterprise/marketplace-pricing-engine.js";

const ROOT = process.cwd();
const SKIP = new Set(["node_modules", ".git", "coverage"]);

interface CandidateRow {
  id: string;
  path: string;
  artifact: string;
  checksum: string;
  checks: Record<string, string>;
  examplePriceCents: number | null;
  published: false;
  reasonNotPublished: string;
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (SKIP.has(entry)) continue;
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

const files = walk(ROOT);
const softwareLike = files.filter(path =>
  /\.(apk|aab|ipa|zip|wasm)$/i.test(path) ||
  /jit[-_]?candidate/i.test(path) ||
  /generated[-_]?artifact/i.test(path),
);

const proofReceipts = files.filter(path => path.includes("/artifacts/proof-receipts/") && path.endsWith(".json"));
const migrations = files.filter(path => path.includes("/packages/db/migrations/") && path.endsWith(".sql"));

resetMarketplaceLifecycleStore();
const rows: CandidateRow[] = [];

for (const path of softwareLike) {
  const bytes = readFileSync(path);
  const checksum = sha256(bytes);
  const text = bytes.toString("utf8");
  const isJit = /^export default async function\s*\(/.test(text.trim());
  const checks: Record<string, string> = {
    located: "YES",
    checksum: checksum,
    provenance: "REPO_FILE_ONLY_NO_TENANT_JOB_BINDING",
    isolatedExecution: "NOT_RUN",
    independentVerification: "NOT_RUN",
    pricingPolicy: loadMarketplacePricingPolicy().status,
    licensePolicy: loadMarketplaceAdmissionPolicy().license ? "CONFIGURED" : "UNSET",
  };
  let examplePriceCents: number | null = null;
  let reason = "Not a tenant-bound production artifact with 21 stage receipts and independent integrity attestation.";
  if (isJit) {
    const record = await advanceMarketplaceLifecycle({
      tenantId: "recovery-audit",
      jobId: "00000000-0000-4000-8000-000000000001",
      displayName: relative(ROOT, path),
      description: "Recovery audit candidate located in the repository working tree.",
      category: "jit_function",
      platform: "server",
      format: "node-esm-default-function-v1",
      bytes,
      sourceSha256: checksum,
      generatorId: "recovery-audit",
      passedStageCount: 0,
      integrityVerdict: "UNVERIFIED",
    });
    checks.isolatedExecution = record.execution?.executed ? "PASSED" : (record.execution?.error ?? "NOT_RUN");
    checks.independentVerification = record.verdict?.verdict ?? "NOT_RUN";
    reason = record.publicationBlockedReasons.join(",") || record.state;
  } else {
    try {
      examplePriceCents = computeMarketplacePrice(
        loadMarketplacePricingPolicy(),
        measurePricingInputs({
          category: path.endsWith(".wasm") ? "library" : "web_app",
          platform: path.endsWith(".wasm") ? "wasm" : "browser",
          bytes,
          verificationDepth: "INTEGRITY_ONLY",
        }),
      ).priceCents;
    } catch {
      examplePriceCents = null;
    }
    if (path.endsWith(".wasm")) {
      reason = "Vendored runtime WASM is not a SOLVEX-produced marketplace product.";
    }
  }
  rows.push({
    id: relative(ROOT, path),
    path: relative(ROOT, path),
    artifact: relative(ROOT, path),
    checksum,
    checks,
    examplePriceCents: path.endsWith(".wasm") ? null : examplePriceCents,
    published: false,
    reasonNotPublished: reason,
  });
}

const report = {
  generatedAt: new Date().toISOString(),
  productionDatabaseInspected: false,
  productionRunWouldDo: "A production recovery run would read tenant-scoped solution jobs, JIT candidates, software artifacts, stage receipts, and verifier attestations from the enterprise database and object store. This audit did not connect to production.",
  pricingPolicy: loadMarketplacePricingPolicy().status,
  licensePolicy: loadMarketplaceAdmissionPolicy().license,
  migrationFiles: migrations.map(path => relative(ROOT, path)),
  proofReceiptCount: proofReceipts.length,
  proofReceiptsAreMarketplaceProducts: false,
  candidates: rows,
  publishedCount: 0,
};

const outPath = process.env.SOLVEX_MARKETPLACE_RECOVERY_REPORT_PATH?.trim()
  || join(ROOT, "docs/enterprise/marketplace-recovery-audit.json");
writeFileSync(outPath, JSON.stringify(report, null, 2));
console.log(JSON.stringify({
  candidateCount: rows.length,
  publishedCount: 0,
  reportPath: relative(ROOT, outPath),
  productionDatabaseInspected: false,
}, null, 2));
