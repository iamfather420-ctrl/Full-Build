import { writeFile, rm } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";

const fail = (message) => {
  process.stderr.write(JSON.stringify({ state: "GUEST_HARNESS_REJECTED", reason: message }));
  process.exitCode = 2;
};
let raw = "";
for await (const chunk of process.stdin) {
  raw += chunk.toString("utf8");
  if (Buffer.byteLength(raw, "utf8") > 13 * 1024 * 1024) {
    fail("input exceeds harness limit");
    process.exit();
  }
}
let packet;
try { packet = JSON.parse(raw); } catch { fail("input is not valid JSON"); process.exit(); }
if (!packet || typeof packet !== "object" || Array.isArray(packet) ||
    typeof packet.artifactSource !== "string" ||
    !packet.testInput || typeof packet.testInput !== "object" || Array.isArray(packet.testInput)) {
  fail("artifactSource and testInput are required");
  process.exit();
}
if (Buffer.byteLength(packet.artifactSource, "utf8") < 1 ||
    Buffer.byteLength(packet.artifactSource, "utf8") > 10 * 1024 * 1024) {
  fail("artifact source size is outside limits");
  process.exit();
}
const artifactPath = `/tmp/solvex-guest-${randomUUID()}.mjs`;
try {
  await writeFile(artifactPath, packet.artifactSource, { flag: "wx", mode: 0o400 });
  const module = await import(pathToFileURL(artifactPath).href);
  if (typeof module.default !== "function") throw new Error("JIT artifact must export a default async function.");
  let timer;
  let result;
  try {
    result = await Promise.race([
      Promise.resolve(module.default(Object.freeze(packet.testInput))),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("artifact execution timed out")), 10_000); }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
  const serialized = JSON.stringify(result ?? null);
  if (Buffer.byteLength(serialized, "utf8") > 32 * 1024) throw new Error("artifact result exceeds 32 KiB.");
  process.stdout.write(JSON.stringify({ state: "GUEST_ARTIFACT_EXECUTED", result: result ?? null }));
} catch (error) {
  process.stderr.write(JSON.stringify({
    state: "GUEST_ARTIFACT_REJECTED",
    reason: error instanceof Error ? error.message : "artifact execution failed",
  }));
  process.exitCode = 1;
} finally {
  await rm(artifactPath, { force: true }).catch(() => undefined);
}
