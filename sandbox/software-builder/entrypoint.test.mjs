import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

const source = readFileSync(new URL("./entrypoint.mjs", import.meta.url), "utf8");
const digest = createHash("sha256").update(source).digest("hex");
const html = Buffer.from("<!doctype html><title>SOLVEX</title>").toString("base64");
const js = Buffer.from("console.log('safe package')").toString("base64");
function run(files) {
  return spawnSync(process.execPath, ["--permission", "--allow-fs-read="+new URL("./entrypoint.mjs", import.meta.url).pathname, "--allow-fs-write=/tmp", new URL("./entrypoint.mjs", import.meta.url).pathname], {
    input: JSON.stringify({ kind:"web_app", target:"browser", files }),
    encoding:"utf8", timeout:5000,
  });
}
const valid = run([{path:"index.html",contentBase64:html},{path:"assets/app.js",contentBase64:js}]);
assert.equal(valid.status, 0, valid.stderr);
const built = JSON.parse(valid.stdout);
assert.equal(built.state, "SOFTWARE_ARTIFACT_BUILT");
assert.equal(built.kind, "web_app");
assert.equal(built.format, "zip");
assert.equal(built.buildRecipeSha256, digest);
assert.equal(createHash("sha256").update(Buffer.from(built.artifactBase64,"base64")).digest("hex"), built.artifactSha256);
assert.equal(Buffer.from(built.artifactBase64,"base64").readUInt32LE(0), 0x04034b50);

const apiPackage = Buffer.from(JSON.stringify({ name:"solvex-api", version:"1.0.0", main:"server.js", scripts:{ start:"node server.js" } })).toString("base64");
const apiServer = Buffer.from("export const handler = () => ({ statusCode: 200 });").toString("base64");
const api = runApi([
  {path:"package.json",contentBase64:apiPackage},
  {path:"server.js",contentBase64:apiServer},
]);
assert.equal(api.status, 0, api.stderr);
const apiBuilt = JSON.parse(api.stdout);
assert.equal(apiBuilt.state, "SOFTWARE_ARTIFACT_BUILT");
assert.equal(apiBuilt.kind, "api_service");
assert.equal(apiBuilt.target, "server");
assert.equal(apiBuilt.format, "zip");

function runApi(files) {
  return spawnSync(process.execPath, ["--permission", "--allow-fs-read="+new URL("./entrypoint.mjs", import.meta.url).pathname, "--allow-fs-write=/tmp", new URL("./entrypoint.mjs", import.meta.url).pathname], {
    input: JSON.stringify({ kind:"api_service", target:"server", files }),
    encoding:"utf8", timeout:5000,
  });
}
const apiMissingEntry = runApi([{path:"package.json",contentBase64:apiPackage}]);
assert.equal(apiMissingEntry.status, 2);
assert.match(JSON.parse(apiMissingEntry.stdout).reason, /main entrypoint/);

for (const files of [
  [{path:"../index.html",contentBase64:html}],
  [{path:"index.html",contentBase64:html},{path:"index.html",contentBase64:html}],
  [{path:".env",contentBase64:html}],
  [{path:"node_modules/pkg/index.js",contentBase64:js}],
  [{path:"index.html",contentBase64:"not-base64"}],
  [{path:"app.js",contentBase64:js}],
]) {
  const result = run(files);
  assert.equal(result.status, 2);
  assert.equal(JSON.parse(result.stdout).state, "SOFTWARE_BUILD_REJECTED");
}
