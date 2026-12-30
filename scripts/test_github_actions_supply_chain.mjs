import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const workflowDir = join(repoRoot, ".github/workflows");
const workflows = readdirSync(workflowDir).filter((name) => name.endsWith(".yml") || name.endsWith(".yaml"));

test("third-party GitHub Actions are pinned to 40-character commit SHAs", () => {
  const unpinned = [];
  for (const name of workflows) {
    const lines = readFileSync(join(workflowDir, name), "utf8").split("\n");
    lines.forEach((line, index) => {
      const match = line.match(/uses:\s*([^\s#]+)/);
      if (!match) return;
      const ref = match[1];
      if (ref.startsWith("./")) return;
      const pin = ref.split("@")[1] ?? "";
      if (!/^[0-9a-f]{40}$/.test(pin)) unpinned.push(`${name}:${index + 1}:${ref}`);
    });
  }
  assert.deepEqual(unpinned, []);
});

test("every workflow declares an explicit permissions block", () => {
  const missing = workflows.filter((name) => !/^permissions:/m.test(readFileSync(join(workflowDir, name), "utf8")));
  assert.deepEqual(missing, []);
});

test("CI installs elan from a pinned commit after SHA-256 verification", () => {
  const ci = readFileSync(join(workflowDir, "ci.yml"), "utf8");
  assert.doesNotMatch(ci, /leanprover\/elan\/master\/elan-init\.sh/);
  assert.doesNotMatch(ci, /curl[^\n]*\|\s*sh/);
  assert.match(ci, /ELAN_COMMIT=36ddaff586712bd1b667caf5ee2a55137eb5a89a/);
  assert.match(ci, /ELAN_INIT_SHA256=a620ff1641616222c8d37c54845492004bb84d6877cdbc944dd65c1aa685bf53/);
  assert.match(ci, /sha256sum -c -/);
});
