import test from "node:test";
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { buildCandidateSolutionSoftwareProject, buildDaisyAndroidSoftwareProject } from "./solution-project-generator.js";

const input={title:"Invoice reconciliation",description:"Review invoice mismatches.",category:"finance",
 problemId:"PRB-0123456789abcdef01234567",jobId:"JOB-0123456789abcdef01234567",
 solution:{kind:"UNIVERSAL_CANDIDATE",architecture:["Tenant-scoped ledger"],implementationSequence:["Capture baseline","Run reversible pilot"]},unknowns:["duplicate source"],constraints:["Do not alter ERP"],
 desiredOutcomes:["Reduce unresolved mismatches"],verificationCriteria:["Compare invoice totals","Record rollback"],
 risks:["Incorrect classification"]};

test("generates a problem-bound browser review workspace with functional capture and export",()=>{
 const p=buildCandidateSolutionSoftwareProject(input);
 assert.equal(p.kind,"web_app");assert.equal(p.target,"browser");assert.equal(p.executionAuthorized,false);assert.equal(p.published,false);
 assert.deepEqual(p.files.map(f=>f.path),["index.html","app.js","README.md"]);
 for(const f of p.files)assert.equal(Buffer.from(f.contentBase64,"base64").toString("base64"),f.contentBase64);
 const app=Buffer.from(p.files[1].contentBase64,"base64").toString("utf8");
 assert.match(app,/Compare invoice totals/);assert.match(app,/Tenant-scoped ledger/);assert.match(app,/Run reversible pilot/);assert.match(app,/SELF_REPORTED_PASS/);assert.match(app,/createObjectURL/);assert.doesNotMatch(app,/fetch\s*\(/);
});
test("escapes embedded content and rejects invalid job identifiers",()=>{
 const p=buildCandidateSolutionSoftwareProject({...input,title:"</script><script>alert(1)</script>"});
 const app=Buffer.from(p.files[1].contentBase64,"base64").toString("utf8");
 assert.doesNotMatch(app,/<\/script>/i);
 assert.throws(()=>buildCandidateSolutionSoftwareProject({...input,jobId:"bad"}),/valid problem and job references/);
});
test("bounds lists to 32 entries",()=>{
 const p=buildCandidateSolutionSoftwareProject({...input,unknowns:Array.from({length:40},(_,i)=>"unknown-"+i)});
 const app=Buffer.from(p.files[1].contentBase64,"base64").toString("utf8");
 assert.match(app,/unknown-31/);assert.doesNotMatch(app,/unknown-32/);
});

test("packages the existing Daisy Android source as a bounded Motorola mobile_app project", async () => {
 const p=await buildDaisyAndroidSoftwareProject({
  title:"DAISY Core Motorola APK",category:"Software Development / Mobile Applications / Android ARM64",
  problemId:"PRB-0123456789abcdef01234567",jobId:"JOB-0123456789abcdef01234567"
 });
 assert.equal(p.kind,"mobile_app");assert.equal(p.target,"android");assert.equal(p.format,"apk");
 assert.equal(p.executionAuthorized,false);assert.equal(p.published,false);
 assert.equal(p.targetDevice,"Motorola XT2417-1 fogo / Android 15 / ARM64");
 const paths=p.files.map(f=>f.path);
 for(const required of ["settings.gradle.kts","gradle/libs.versions.toml","app/build.gradle.kts","app/src/main/AndroidManifest.xml","app/src/main/java/com/example/MainActivity.kt","app/secrets.defaults.properties","index.html","style.css","app.js"]) {
  assert.ok(paths.includes(required),"missing "+required);
 }
 assert.ok(paths.every(path=>!path.split("/").some(part=>part.startsWith("."))));
 assert.ok(paths.every(path=>!/(^|\\/)(local\\.properties|.*\\.jks|.*\\.keystore)$/i.test(path)));
 for(const f of p.files)assert.equal(Buffer.from(f.contentBase64,"base64").toString("base64"),f.contentBase64);
});
