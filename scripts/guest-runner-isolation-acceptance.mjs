#!/usr/bin/env node
// Real Docker isolation evidence for the pinned guest sandbox image.
// This is CI/host evidence. It is not a production Render receipt.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";

const image = process.env.SOLVEX_GUEST_SANDBOX_IMAGE_TAG || "solvex-guest-sandbox:validation";
const requireDocker = process.env.SOLVEX_REQUIRE_GUEST_DOCKER === "1";
const canary = `host-secret-${randomUUID()}`;
const limits = [
  "--init", "--network=none", "--ipc=private", "--cgroupns=private", "--restart=no",
  "--read-only", "--memory=256m", "--memory-swap=256m", "--cpus=1", "--pids-limit=32",
  "--ulimit", "nofile=64:64", "--ulimit", "fsize=1048576:1048576", "--ulimit", "core=0:0",
  "--user=65534:65534", "--cap-drop=ALL", "--security-opt=no-new-privileges",
  "--tmpfs", "/tmp:rw,noexec,nosuid,nodev,size=16m",
];

function docker(args, input) {
  return new Promise((resolve) => {
    const child = spawn("docker", args, {
      env: { ...process.env, SOLVEX_HOST_SECRET_CANARY: canary },
      stdio: ["pipe", "pipe", "pipe"],
    });
    const stdout = [];
    const stderr = [];
    child.stdout.on("data", (chunk) => stdout.push(chunk));
    child.stderr.on("data", (chunk) => stderr.push(chunk));
    child.on("error", (error) => resolve({ code: 127, stdout: "", stderr: error.message, error }));
    child.on("close", (code) => resolve({
      code: code ?? 1,
      stdout: Buffer.concat(stdout).toString("utf8"),
      stderr: Buffer.concat(stderr).toString("utf8"),
    }));
    if (input == null) child.stdin.end();
    else child.stdin.end(input);
  });
}

const results = [];
function record(name, pass, evidence) {
  results.push({ name, pass, evidence });
}

const version = await docker(["version", "--format", "{{.Server.Version}}"]);
if (version.code !== 0) {
  const report = {
    status: "BLOCKED_DOCKER_UNAVAILABLE",
    production: false,
    alwaysOn: false,
    detail: "No Docker engine is reachable from this process. Isolation tests were not executed and are not treated as passed.",
  };
  console.log(JSON.stringify(report, null, 2));
  process.exit(requireDocker ? 1 : 3);
}

const identity = await docker(["image", "inspect", "--format", "{{.Id}} {{.Config.User}}", image]);
record("image-pinned-non-root", identity.code === 0 && identity.stdout.includes("sha256:") && identity.stdout.includes("65534"), identity.stdout.trim());

const positiveInput = JSON.stringify({
  artifactSource: "export default async function(input) { return { echo: input.message, isolated: true }; }",
  testInput: { message: "guest-sandbox-ok" },
});
const positive = await docker(["run", "--rm", "-i", ...limits, image, "--guest-test"], positiveInput);
let positiveOk = false;
try {
  const parsed = JSON.parse(positive.stdout);
  positiveOk = positive.code === 0 && parsed.state === "GUEST_ARTIFACT_EXECUTED" && parsed.result?.echo === "guest-sandbox-ok" && parsed.result?.isolated === true;
} catch { positiveOk = false; }
record("guest-execution", positiveOk, positiveOk ? "GUEST_ARTIFACT_EXECUTED" : positive.stderr.slice(0, 300));

const escapeInput = JSON.stringify({
  artifactSource: "import { writeFile } from \"node:fs/promises\"; export default async function() { await writeFile(\"/etc/solvex-guest-escape\", \"blocked\"); return \"unexpected\"; }",
  testInput: {},
});
const escape = await docker(["run", "--rm", "-i", ...limits, image, "--guest-test"], escapeInput);
record("filesystem-escape-denied", escape.code !== 0, `exit=${escape.code}`);

const uid = await docker(["run", "--rm", ...limits, "--entrypoint", "node", image, "-e", "process.stdout.write(process.getuid()+':'+process.getgid())"]);
record("runtime-uid-gid", uid.stdout.trim() === "65534:65534", uid.stdout.trim());

const network = await docker(["run", "--rm", ...limits, "--entrypoint", "node", image, "-e", "const net=require('node:net'); const socket=net.connect(9,'10.255.255.1'); socket.setTimeout(1500); socket.on('connect',()=>{process.stdout.write('NET_OPEN'); process.exit(2)}); const blocked=()=>{process.stdout.write('NET_BLOCKED'); process.exit(0)}; socket.on('error', blocked); socket.on('timeout', blocked);"]);
record("network-none", network.stdout.includes("NET_BLOCKED") && !network.stdout.includes("NET_OPEN"), network.stdout.trim());

const env = await docker(["run", "--rm", ...limits, "--entrypoint", "node", image, "-e", "process.stdout.write(JSON.stringify(process.env))"]);
record("host-secret-not-injected", !env.stdout.includes(canary) && !env.stdout.includes("SOLVEX_HOST_SECRET_CANARY"), "canary absent from guest env");

const name = `solvex-sandbox-accept-${randomUUID()}`;
const started = await docker(["run", "-d", "--name", name, ...limits, "--entrypoint", "node", image, "-e", "setTimeout(()=>{}, 30000)"]);
let inspected = null;
if (started.code === 0) {
  const inspection = await docker(["inspect", name]);
  try { inspected = JSON.parse(inspection.stdout)[0]; } catch { inspected = null; }
}
await docker(["rm", "-f", name]);
const host = inspected?.HostConfig ?? {};
const binds = JSON.stringify(host.Binds ?? []);
const mounts = JSON.stringify(inspected?.Mounts ?? []);
record("resource-limits", Boolean(inspected) && host.Memory === 256 * 1024 * 1024 && host.MemorySwap === 256 * 1024 * 1024 && host.NanoCpus === 1_000_000_000 && host.PidsLimit === 32 && host.ReadonlyRootfs === true && host.Privileged === false && String(host.NetworkMode) === "none" && (host.CapDrop ?? []).includes("ALL") && !binds.includes("docker.sock") && !mounts.includes("docker.sock"), {
  memory: host.Memory ?? null,
  pids: host.PidsLimit ?? null,
  network: host.NetworkMode ?? null,
  privileged: host.Privileged ?? null,
});

const firstMessage = `concurrent-a-${randomUUID()}`;
const secondMessage = `concurrent-b-${randomUUID()}`;
const packet = (message) => JSON.stringify({
  artifactSource: "export default async function(input) { return { echo: input.message }; }",
  testInput: { message },
});
const [first, second] = await Promise.all([
  docker(["run", "--rm", "-i", ...limits, image, "--guest-test"], packet(firstMessage)),
  docker(["run", "--rm", "-i", ...limits, image, "--guest-test"], packet(secondMessage)),
]);
let isolated = false;
try {
  isolated = JSON.parse(first.stdout).result.echo === firstMessage && JSON.parse(second.stdout).result.echo === secondMessage && !first.stdout.includes(secondMessage) && !second.stdout.includes(firstMessage);
} catch { isolated = false; }
record("concurrent-isolation", isolated, isolated ? "distinct echoes" : "outputs crossed or failed");

const report = {
  status: results.every((result) => result.pass) ? "ISOLATION_EVIDENCE_PASS" : "ISOLATION_EVIDENCE_FAIL",
  production: false,
  alwaysOn: false,
  image,
  results,
};
console.log(JSON.stringify(report, null, 2));
process.exit(report.status === "ISOLATION_EVIDENCE_PASS" ? 0 : 1);
