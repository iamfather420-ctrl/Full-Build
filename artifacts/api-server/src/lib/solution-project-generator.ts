import { Buffer } from "node:buffer";
import { readdir, readFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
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


const DAISY_ANDROID_ROOT = resolve(fileURLToPath(new URL("../../../../", import.meta.url)));
const DAISY_ANDROID_SOURCE_ROOTS = [
  "app",
  "gradle",
] as const;
const DAISY_ANDROID_ROOT_FILES = [
  "settings.gradle.kts",
  "gradle.properties",
  "index.html",
  "style.css",
  "app.js",
] as const;
const DAISY_ANDROID_IGNORED_DIRS = new Set([".git", ".gradle", "build", "node_modules", "outputs", "captures"]);
const DAISY_ANDROID_MAX_FILES = 900;
const DAISY_ANDROID_MAX_FILE_BYTES = 2 * 1024 * 1024;
const DAISY_ANDROID_MAX_TOTAL_BYTES = 12 * 1024 * 1024;

async function collectDaisyAndroidFiles(root: string, directory: string, files: Array<{ path: string; contentBase64: string }>, budget: { bytes: number }): Promise<void> {
  const entries = await readdir(directory, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (entry.name.startsWith(".") || DAISY_ANDROID_IGNORED_DIRS.has(entry.name) || entry.isSymbolicLink()) continue;
    const absolute = join(directory, entry.name);
    if (entry.isDirectory()) {
      await collectDaisyAndroidFiles(root, absolute, files, budget);
      continue;
    }
    if (!entry.isFile()) continue;
    const path = relative(root, absolute).split("\\\\").join("/");
    if (!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,239}$/.test(path) || path.split("/").some(part => part === "." || part === "..")) continue;
    const bytes = await readFile(absolute);
    if (bytes.length > DAISY_ANDROID_MAX_FILE_BYTES) throw new TypeError("Daisy Android source file exceeds the bounded project limit.");
    budget.bytes += bytes.length;
    if (budget.bytes > DAISY_ANDROID_MAX_TOTAL_BYTES || files.length >= DAISY_ANDROID_MAX_FILES) {
      throw new TypeError("Daisy Android source project exceeds the bounded project limit.");
    }
    files.push({ path, contentBase64: bytes.toString("base64") });
  }
}

/** Package the existing, repository-owned Daisy Android application as a typed Android project. */
export async function buildDaisyAndroidSoftwareProject(input: { title: string; category: string; problemId: string; jobId: string }) {
  if (!/^PRB-[a-f0-9]{24}$/.test(input.problemId) || !/^JOB-[a-f0-9]{24}$/.test(input.jobId)) {
    throw new TypeError("Daisy Android project requires valid problem and job references.");
  }
  const files: Array<{ path: string; contentBase64: string }> = [];
  const budget = { bytes: 0 };
  for (const rootName of DAISY_ANDROID_SOURCE_ROOTS) {
    const root = join(DAISY_ANDROID_ROOT, rootName);
    await collectDaisyAndroidFiles(DAISY_ANDROID_ROOT, root, files, budget);
  }
  for (const relativePath of DAISY_ANDROID_ROOT_FILES) {
    const bytes = await readFile(join(DAISY_ANDROID_ROOT, relativePath));
    if (bytes.length > DAISY_ANDROID_MAX_FILE_BYTES) throw new TypeError("Daisy Android root source file exceeds the bounded project limit.");
    budget.bytes += bytes.length;
    if (budget.bytes > DAISY_ANDROID_MAX_TOTAL_BYTES) throw new TypeError("Daisy Android source project exceeds the bounded project limit.");
    files.push({ path: relativePath, contentBase64: bytes.toString("base64") });
  }
  const required = ["settings.gradle.kts", "gradle/libs.versions.toml", "app/build.gradle.kts", "app/src/main/AndroidManifest.xml"];
  for (const path of required) {
    if (!files.some(file => file.path === path)) throw new TypeError("Daisy Android project is missing required source: " + path);
  }
  files.sort((a, b) => a.path.localeCompare(b.path));
  const displayName = input.title.replace(/[^A-Za-z0-9 ._+-]/g, " ").replace(/\\s+/g, " ").trim().slice(0, 120) || "DAISY Core";
  return {
    kind: "mobile_app" as const,
    target: "android" as const,
    format: "apk" as const,
    displayName,
    version: "1.0.0",
    files,
    generation: "EXISTING_DAISY_ANDROID_SOURCE" as const,
    targetDevice: "Motorola XT2417-1 fogo / Android 15 / ARM64",
    executionAuthorized: false as const,
    published: false as const,
  };
}
