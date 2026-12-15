import { createHash, createPrivateKey } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { canonicalBytes, signRecord } from "./verify-authorization.mjs";

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const DOCUMENT_ID = "daisy-open-language-corpus";
export const DATASET_SHA256 = "6234b8bed7fa032b95dc7abe3bd2e24a6aed02bf201a67a3a022189f049acec3";
export const TENANT = "iamfather420-ctrl/Full-Build";
export const LOC_GATE = "sources/loc-english-grammar-source-collection/manifests/learning-engine-gate-2026-11-27.json";
const DATASET = "training/daisy-corpus/datasets/language-model-corpus.jsonl";

function fail(message) {
  throw new Error(message);
}

export function assertPrivateKeyOutsideRepo(keyPath, repoRoot = REPO_ROOT) {
  if (!keyPath || typeof keyPath !== "string") fail("Private key path is required.");
  const resolved = path.resolve(keyPath);
  const root = path.resolve(repoRoot);
  if (resolved === root || resolved.startsWith(root + path.sep)) {
    fail("Private key must stay outside the repository.");
  }
  if (/\.(spki\.pem|pub)$/i.test(resolved)) fail("Refusing to sign with a public-key file.");
  return resolved;
}

export function assertOutputAllowed(outPath, repoRoot = REPO_ROOT) {
  if (!outPath || typeof outPath !== "string") fail("Output gate path is required.");
  const resolved = path.resolve(repoRoot, outPath);
  const root = path.resolve(repoRoot);
  if (resolved === path.resolve(root, LOC_GATE)) fail("Refusing to write the Library of Congress gate.");
  const trust = path.resolve(root, "training/daisy-smollm2/trust-root");
  if (resolved === trust || resolved.startsWith(trust + path.sep)) {
    fail("Refusing to write a gate into the trust root.");
  }
  if (/\.(pem|key)$/i.test(resolved)) fail("Refusing to write a key file.");
  return resolved;
}

export function datasetSha256(datasetPath = path.join(REPO_ROOT, DATASET)) {
  const hash = createHash("sha256").update(readFileSync(datasetPath)).digest("hex");
  if (hash !== DATASET_SHA256) {
    fail(`Dataset hash ${hash} does not match the authorization pin ${DATASET_SHA256}.`);
  }
  return hash;
}

export function authorizationRecord({ keyId, approver, authorizationId, issuedAt, expiresAt, sourceSha256 }) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/.test(keyId ?? "")) fail("keyId must match the public-key filename stem.");
  if (typeof approver !== "string" || !approver.trim()) fail("approver must be the human who holds the private key.");
  if (typeof authorizationId !== "string" || !authorizationId.trim()) fail("authorizationId is required.");
  if (!Number.isFinite(Date.parse(issuedAt)) || !Number.isFinite(Date.parse(expiresAt))) {
    fail("issuedAt and expiresAt must be ISO-8601 timestamps.");
  }
  if (sourceSha256 !== DATASET_SHA256) fail("sourceSha256 does not match the pinned dataset.");
  return {
    schema: "daisy-training-authorization/v1",
    algorithm: "Ed25519",
    operation: "daisy-model-training",
    authorizationId,
    approver: approver.trim(),
    keyId,
    scope: "optimizer-update",
    tenant: TENANT,
    documentId: DOCUMENT_ID,
    sourceSha256,
    issuedAt,
    expiresAt,
  };
}

function readArg(flag) {
  const index = process.argv.indexOf(flag);
  return index === -1 ? "" : process.argv[index + 1] ?? "";
}

function main() {
  const dataset = datasetSha256(path.resolve(REPO_ROOT, readArg("--dataset") || DATASET));
  if (process.argv.includes("--check-dataset")) {
    process.stdout.write(`${dataset}\n`);
    return;
  }
  const keyPath = assertPrivateKeyOutsideRepo(readArg("--private-key"));
  const outPath = assertOutputAllowed(readArg("--out"));
  const record = authorizationRecord({
    keyId: readArg("--key-id"),
    approver: readArg("--approver"),
    authorizationId: readArg("--authorization-id"),
    issuedAt: readArg("--issued-at"),
    expiresAt: readArg("--expires-at"),
    sourceSha256: dataset,
  });
  const now = Date.now();
  if (Date.parse(record.issuedAt) > now + 5 * 60 * 1000) fail("issuedAt is more than five minutes in the future.");
  if (Date.parse(record.expiresAt) <= now) fail("expiresAt is not in the future.");
  const privateKey = createPrivateKey(readFileSync(keyPath));
  if (privateKey.asymmetricKeyType !== "ed25519") fail("Private key is not Ed25519.");
  const signature = signRecord(record, privateKey);
  const gate = {
    schema: "daisy-open-language-training-gate/v1",
    purpose: "Owner-signed optimizer authorization for daisy-open-language-corpus. Not a Library of Congress gate.",
    authorization: { ...record, signature },
    revocations: [],
  };
  writeFileSync(outPath, `${JSON.stringify(gate, null, 2)}\n`);
  process.stdout.write(`Wrote ${outPath}\nCanonical bytes ${canonicalBytes(record).length}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try { main(); }
  catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exit(2);
  }
}
