import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export interface CandidateSolutionProjectInput {
  title: string; description: string; category: string; problemId: string; jobId: string;
  solution: Record<string, unknown>; unknowns: readonly string[]; constraints: readonly string[];
  desiredOutcomes: readonly string[]; verificationCriteria: readonly string[]; risks: readonly string[];
}

function clean(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}
function cleanList(values: readonly string[]): string[] {
  return values.slice(0, 32).map(value => clean(value, 500)).filter(Boolean);
}
function safeJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

export function buildCandidateSolutionSoftwareProject(input: CandidateSolutionProjectInput) {
  if (!/^PRB-[a-f0-9]{24}$/.test(input.problemId) || !/^JOB-[a-f0-9]{24}$/.test(input.jobId)) {
    throw new TypeError("Candidate project requires valid problem and job references.");
  }
  const title = clean(input.title, 300) || "SOLVEX Candidate Review";
  const displayName = title.replace(/[^A-Za-z0-9 ._+-]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "SOLVEX Candidate Review";
  const spec = {
    title, description: clean(input.description, 12000), category: clean(input.category, 80),
    problemId: input.problemId, jobId: input.jobId, solution: input.solution,
    unknowns: cleanList(input.unknowns), constraints: cleanList(input.constraints),
    desiredOutcomes: cleanList(input.desiredOutcomes), verificationCriteria: cleanList(input.verificationCriteria),
    risks: cleanList(input.risks),
  };
  const html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>SOLVEX Candidate Workspace</title><style>' +
    'body{font:16px system-ui;margin:0;background:#f3f5f8;color:#182334}header{background:#14243a;color:white;padding:28px}main{max-width:960px;margin:24px auto;padding:0 16px}.panel{background:white;border:1px solid #dce2e9;border-radius:12px;padding:18px;margin:14px 0}.notice{background:#fff3d4;padding:14px;border-radius:10px}label{display:block;font-weight:600;margin:8px 0}input,textarea,select{box-sizing:border-box;width:100%;padding:10px;border:1px solid #cbd4df;border-radius:7px;font:inherit}button{background:#174c83;color:white;border:0;padding:11px 16px;border-radius:8px;font-weight:700;margin-top:10px}.row{display:grid;grid-template-columns:1fr 1fr;gap:12px}.muted{color:#647184}.item{border-top:1px solid #e6eaf0;padding:10px 0;overflow-wrap:anywhere}footer{text-align:center;color:#647184;padding:20px;font-size:12px}@media(max-width:600px){.row{grid-template-columns:1fr}}</style><script defer src="./app.js"></script></head><body><header><small>SOLVEX · GENERATED CANDIDATE</small><h1 id="title"></h1><p id="description"></p><strong>PRIVATE CANDIDATE · NOT VERIFIED</strong></header><main><div class="notice"><b>Review boundary</b><p>This generated workspace is tailored to the submitted problem and proposed solution structure. Data stays in this browser session until exported. Evidence references remain unverified; test results are self-reported. No execution or publication is authorized.</p></div><section class="panel"><h2>Observations</h2><form id="obs"><label>Observation or measurement<textarea id="obsText" maxlength="2000" required></textarea></label><label>Source reference<input id="obsSource" maxlength="500"></label><button>Add observation</button></form><div id="observations"></div></section><section class="panel"><h2>Proposed implementation</h2><div id="solution"></div></section><section class="panel"><h2>Evidence references</h2><form id="evidence"><div class="row"><label>Description<input id="evidenceLabel" maxlength="500" required></label><label>Reference / location<input id="evidenceRef" maxlength="500"></label></div><button>Add evidence reference</button></form><div id="evidenceItems"></div></section><section class="panel"><h2>Verification criteria</h2><p class="muted">Statuses are self-reported and are not independent proof.</p><div id="criteria"></div></section><section class="panel"><h2>Constraints, outcomes, unknowns and risks</h2><div id="context"></div></section><section class="panel"><h2>Export review session</h2><p class="muted">No data is uploaded. Export a JSON record to retain this session.</p><button id="export" type="button">Export JSON</button></section></main><footer>No external dependencies · No network requests · No execution authority</footer></body></html>';
  const app = String.raw`const SPEC = ${safeJson(spec)};
const state={observations:[],evidence:[],criteria:(SPEC.verificationCriteria||[]).map((text,id)=>({id,text,status:"NOT_RUN"}))};
const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=String(text);return n;};
const addList=(parent,values)=>{(values.length?values:["Not supplied"]).forEach(v=>parent.appendChild(el("p",v)));};
function render(){
 document.getElementById("title").textContent=SPEC.title;
 document.getElementById("description").textContent=SPEC.description;
 const sol=document.getElementById("solution");sol.replaceChildren();
 const architecture=el("div");architecture.appendChild(el("h3","Candidate architecture"));addList(architecture,(SPEC.solution&&SPEC.solution.architecture)||[]);sol.appendChild(architecture);
 const sequence=el("div");sequence.appendChild(el("h3","Implementation sequence"));addList(sequence,(SPEC.solution&&SPEC.solution.implementationSequence)||[]);sol.appendChild(sequence);

 const obs=document.getElementById("observations");obs.replaceChildren();
 if(!state.observations.length)obs.appendChild(el("p","No observations in this session."));
 state.observations.forEach(x=>{const d=el("div");d.className="item";d.appendChild(el("b",x.text));d.appendChild(el("p","Source: "+(x.source||"Not supplied")+" · "+x.at));obs.appendChild(d);});
 const ev=document.getElementById("evidenceItems");ev.replaceChildren();
 if(!state.evidence.length)ev.appendChild(el("p","No evidence references in this session."));
 state.evidence.forEach(x=>{const d=el("div");d.className="item";d.appendChild(el("b",x.label));d.appendChild(el("p","Reference: "+(x.ref||"Not supplied")+" · UNVERIFIED"));ev.appendChild(d);});
 const cr=document.getElementById("criteria");cr.replaceChildren();
 state.criteria.forEach(x=>{const d=el("div");d.className="item";d.appendChild(el("p",x.text));const s=el("select");[["NOT_RUN","Not run"],["SELF_REPORTED_PASS","Self-reported pass"],["SELF_REPORTED_FAIL","Self-reported fail"],["BLOCKED","Blocked"]].forEach(([v,t])=>{const o=el("option",t);o.value=v;s.appendChild(o);});s.value=x.status;s.addEventListener("change",()=>x.status=s.value);d.appendChild(s);cr.appendChild(d);});
 const ctx=document.getElementById("context");ctx.replaceChildren();
 [["Constraints",SPEC.constraints],["Desired outcomes",SPEC.desiredOutcomes],["Unknowns",SPEC.unknowns],["Risks",SPEC.risks]].forEach(([name,values])=>{const d=el("div");d.appendChild(el("h3",name));addList(d,values);ctx.appendChild(d);});
}
document.getElementById("obs").addEventListener("submit",e=>{e.preventDefault();const text=document.getElementById("obsText").value.trim();if(!text)return;state.observations.push({text,source:document.getElementById("obsSource").value.trim(),at:new Date().toISOString(),verification:"UNVERIFIED"});e.target.reset();render();});
document.getElementById("evidence").addEventListener("submit",e=>{e.preventDefault();const label=document.getElementById("evidenceLabel").value.trim();if(!label)return;state.evidence.push({label,ref:document.getElementById("evidenceRef").value.trim(),at:new Date().toISOString(),status:"UNVERIFIED_REFERENCE"});e.target.reset();render();});
document.getElementById("export").addEventListener("click",()=>{const data={contract:"SOLVEX_CANDIDATE_REVIEW_EXPORT_V1",problemId:SPEC.problemId,jobId:SPEC.jobId,exportedAt:new Date().toISOString(),verification:"SELF_REPORTED_ONLY_NOT_INDEPENDENT_PROOF",executionAuthorized:false,published:false,observations:state.observations,evidence:state.evidence,criteria:state.criteria};const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:"application/json"}));const a=el("a");a.href=url;a.download="solvex-candidate-review.json";document.body.appendChild(a);a.click();a.remove();URL.revokeObjectURL(url);});
render();
`;
  const readme = "# " + displayName + "\n\nGenerated as a deterministic, problem-bound candidate review workspace.\n\n- Problem: " + input.problemId +
    "\n- Job: " + input.jobId + "\n- Browser-only; no external dependencies or network requests.\n- Session data is held in memory until refresh/close; export JSON to retain it.\n- Evidence references are unverified; criterion results are self-reported.\n- Execution and publication are not authorized.\n\nThis workspace captures observations, evidence references and test reports. It is not an independent verifier or a claim that the operational solution has been implemented.\n";
  const files = [ ["index.html",html], ["app.js",app], ["README.md",readme] ].map(([path,content])=>({path,contentBase64:Buffer.from(content,"utf8").toString("base64")}));
  return { kind:"web_app" as const, target:"browser" as const, displayName, version:"1.0.0", files,
    generation:"DETERMINISTIC_CANDIDATE_REVIEW_WORKSPACE" as const, executionAuthorized:false as const, published:false as const };
}


export interface SolvexAndroidSoftwareProject {
  kind: "mobile_app";
  target: "android";
  format: "apk";
  displayName: string;
  version: "1.0.0";
  targetDevice: string;
  sourceRepository: string;
  sourceCommit: string;
  sourceManifestSha256: string;
  sourceBundleSha256: string;
  files: Array<{ path: string; contentBase64: string }>;
  generation: "PINNED_NATIVE_ANDROID_SOURCE_SNAPSHOT";
  executionAuthorized: false;
  published: false;
}

export function buildSolvexAndroidSoftwareProject(input: CandidateSolutionProjectInput): SolvexAndroidSoftwareProject {
  if (!/^PRB-[a-f0-9]{24}$/.test(input.problemId) || !/^JOB-[a-f0-9]{24}$/.test(input.jobId)) {
    throw new TypeError("Motorola Android project requires valid problem and job references.");
  }
  const sourceRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../android-source");
  const manifestPath = join(sourceRoot, "solvex-source-manifest.json");
  const manifestBytes = readFileSync(manifestPath);
  const manifest = JSON.parse(manifestBytes.toString("utf8")) as Record<string, unknown>;
  const targetDevice = "Motorola XT2417-1 fogo / Android 15 / ARM64";
  if (manifest.schema !== "SOLVEX_ANDROID_SOURCE_SNAPSHOT_V1" ||
      manifest.sourceRepository !== "iamfather420-ctrl/app-builder-workspace" ||
      manifest.sourceCommit !== "11b7a25b2f5b64ef92de63004829d2af3c2fb1d3" ||
      manifest.packageName !== "com.uarefake.solvex" ||
      manifest.targetDevice !== targetDevice) {
    throw new TypeError("Pinned SOLVEX Android source manifest does not match the Motorola target.");
  }

  const files: Array<{ path: string; contentBase64: string }> = [];
  const digest = createHash("sha256");
  const paths: string[] = [];
  let totalBytes = 0;
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith(".") || ["build", ".gradle", "local.properties"].includes(entry.name)) continue;
      const absolute = join(directory, entry.name);
      if (entry.isDirectory()) {
        walk(absolute);
        continue;
      }
      if (!entry.isFile()) continue;
      const path = relative(sourceRoot, absolute).split(sep).join("/");
      const size = statSync(absolute).size;
      if (size < 1 || size > 2 * 1024 * 1024) throw new TypeError("Android source file exceeds the bounded project file limit.");
      const bytes = readFileSync(absolute);
      totalBytes += bytes.length;
      if (totalBytes > 12 * 1024 * 1024 || files.length >= 900) {
        throw new TypeError("Android source bundle exceeds the bounded project limits.");
      }
      digest.update(path, "utf8");
      digest.update(Buffer.from([0]));
      digest.update(bytes);
      digest.update(Buffer.from([0]));
      paths.push(path);
      files.push({ path, contentBase64: bytes.toString("base64") });
    }
  };
  walk(sourceRoot);
  const required = [
    "solvex-source-manifest.json", "settings.gradle.kts", "build.gradle.kts", "gradle.properties",
    "app/build.gradle.kts", "app/src/main/AndroidManifest.xml",
    "app/src/main/java/com/uarefake/solvex/MainActivity.java",
    "app/src/main/java/com/uarefake/solvex/DraftStore.java",
    "app/src/main/java/com/uarefake/solvex/TokenVault.java",
    "app/src/main/java/com/uarefake/solvex/ShareFileProvider.java",
    "app/src/main/java/com/uarefake/solvex/PkceUtil.java",
    "app/src/test/java/com/uarefake/solvex/PkceUtilTest.java",
  ];
  if (required.some(path => !paths.includes(path))) {
    throw new TypeError("Pinned SOLVEX Android project is missing a required source file.");
  }
  return {
    kind: "mobile_app",
    target: "android",
    format: "apk",
    displayName: "SOLVEX Mobile Terminal",
    version: "1.0.0",
    targetDevice,
    sourceRepository: String(manifest.sourceRepository),
    sourceCommit: String(manifest.sourceCommit),
    sourceManifestSha256: createHash("sha256").update(manifestBytes).digest("hex"),
    sourceBundleSha256: digest.digest("hex"),
    files,
    generation: "PINNED_NATIVE_ANDROID_SOURCE_SNAPSHOT",
    executionAuthorized: false,
    published: false,
  };
}
