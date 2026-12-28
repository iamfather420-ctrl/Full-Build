import test from "node:test";
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { buildCandidateSolutionSoftwareProject, buildSolvexAndroidSoftwareProject } from "./solution-project-generator.js";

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


test("builds the pinned SOLVEX native Android source snapshot for the Motorola target", () => {
 const project=buildSolvexAndroidSoftwareProject(input);
 assert.equal(project.kind,"mobile_app");
 assert.equal(project.target,"android");
 assert.equal(project.format,"apk");
 assert.equal(project.displayName,"SOLVEX Mobile Terminal");
 assert.equal(project.targetDevice,"Motorola XT2417-1 fogo / Android 15 / ARM64");
 assert.equal(project.sourceRepository,"iamfather420-ctrl/app-builder-workspace");
 assert.equal(project.sourceCommit,"af0b4df3708747bdd36530210e1f7777ea474de3");
 assert.equal(project.executionAuthorized,false);
 assert.equal(project.published,false);
 const files=new Map(project.files.map(file=>[file.path,Buffer.from(file.contentBase64,"base64").toString("utf8")]));
 assert.ok(files.has("app/src/main/java/com/uarefake/solvex/MainActivity.java"));
 assert.ok(files.has("app/src/main/AndroidManifest.xml"));
 assert.ok(files.has("app/src/main/java/com/uarefake/solvex/PkceUtil.java"));
 assert.ok(files.has("app/src/test/java/com/uarefake/solvex/PkceUtilTest.java"));
 assert.match(files.get("app/src/main/java/com/uarefake/solvex/MainActivity.java"),/SQLiteOpenHelper|DraftStore/);
 assert.match(files.get("app/src/main/java/com/uarefake/solvex/MainActivity.java"),/ACTION_SEND/);
 assert.ok(/^[a-f0-9]{64}$/.test(project.sourceBundleSha256));
 assert.ok(/^[a-f0-9]{64}$/.test(project.sourceManifestSha256));
});
