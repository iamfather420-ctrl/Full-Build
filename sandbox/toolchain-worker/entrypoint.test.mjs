import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
const src=readFileSync(new URL("./entrypoint.mjs",import.meta.url),"utf8");
const recipe=createHash("sha256").update(src).digest("hex");
const image="ghcr.io/solvex/solvex-toolchain-services@sha256:"+"c".repeat(64);
const pkg=Buffer.from(JSON.stringify({name:"fixture",version:"1.0.0",main:"server.js"})).toString("base64");
const server=Buffer.from("export const handler=()=>({statusCode:200});").toString("base64");
function run(overrides={},files=[{path:"package.json",contentBase64:pkg},{path:"server.js",contentBase64:server}]){const input={schemaVersion:1,family:"services",kind:"cloud_service",target:"server",format:"zip",toolchainImageDigest:image,files,policy:{networkAccess:false,dependencyInstallAllowed:false,customerArtifactExecutionAllowed:false,outputMaxBytes:20*1024*1024},...overrides};return spawnSync(process.execPath,["--permission","--allow-fs-read="+new URL(".",import.meta.url).pathname,new URL("./entrypoint.mjs",import.meta.url).pathname],{input:JSON.stringify(input),encoding:"utf8",timeout:5000});}
const good=run();assert.equal(good.status,0,good.stderr);const out=JSON.parse(good.stdout);
assert.equal(out.state,"SOFTWARE_ARTIFACT_BUILT");assert.equal(out.kind,"cloud_service");assert.equal(out.format,"zip");assert.equal(out.entrypoint,"server.js");assert.equal(out.buildRecipeSha256,recipe);assert.equal(out.toolchainImageDigest,image);assert.equal(out.networkAccess,false);assert.equal(out.dependencyInstallPerformed,false);assert.equal(out.customerArtifactExecuted,false);
const bytes=Buffer.from(out.artifactBase64,"base64");assert.equal(bytes.readUInt32LE(0),0x04034b50);assert.equal(createHash("sha256").update(bytes).digest("hex"),out.artifactSha256);assert.equal(bytes.length,out.sizeBytes);
const zipCheck=spawnSync("python3",["-c",'import io,sys,zipfile\nb=bytes.fromhex(sys.argv[1])\nwith zipfile.ZipFile(io.BytesIO(b)) as z:\n assert z.testzip() is None\n assert z.namelist()==["package.json","server.js"]',bytes.toString("hex")],{encoding:"utf8"});
assert.equal(zipCheck.status,0,zipCheck.stderr);
const invalid=[run({family:"android"}),run({format:"container_image_digest"}),run({policy:{networkAccess:true,dependencyInstallAllowed:false,customerArtifactExecutionAllowed:false,outputMaxBytes:100000}}),run({},[{path:"../package.json",contentBase64:pkg},{path:"server.js",contentBase64:server}]),run({},[{path:"package.json",contentBase64:Buffer.from(JSON.stringify({name:"x",dependencies:{express:"^4"}})).toString("base64")},{path:"index.js",contentBase64:server}]),run({},[{path:"package.json",contentBase64:Buffer.from("{").toString("base64")},{path:"index.js",contentBase64:server}]),run({},[{path:"package.json",contentBase64:pkg},{path:"server.js",contentBase64:server},{path:"server.js",contentBase64:server}])];
for(const result of invalid){assert.equal(result.status,2,result.stderr);assert.equal(JSON.parse(result.stdout).state,"SOFTWARE_BUILD_REJECTED");}
