import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let source = '';
for await (const chunk of process.stdin) {
  source += chunk.toString('utf8');
  if (Buffer.byteLength(source) > 100_000) {
    process.stdout.write(JSON.stringify({ accepted: false, reason: 'source exceeds 100 KB' }));
    process.exit(0);
  }
}

// Bind the receipt to the exact submitted bytes, not to transpiled output.
const inputSha = createHash('sha256').update(source).digest('hex');
const limits = {
  encoding: 'utf8',
  timeout: 15_000,
  maxBuffer: 128 * 1024,
  env: { PATH: process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin', NODE_OPTIONS: '--max-old-space-size=128' },
  cwd: '/tmp'
};

// Transpile TypeScript to JavaScript inside the isolated, digest-pinned image.
// The original source hash above remains the value carried by the sandbox receipt.
const transpile = spawnSync('esbuild', ['--loader=ts', '--format=esm', '--target=node22', '--log-level=error'], {
  ...limits,
  input: source
});
let run = null;
if (!transpile.error && transpile.status === 0) {
  run = spawnSync(process.execPath, ['--input-type=module'], {
    ...limits,
    input: transpile.stdout ?? ''
  });
} else if (transpile.error?.code === 'ENOENT') {
  // The Kinetic Render image has the verifier but not esbuild or a nested Docker
  // daemon. The solution checker is already JavaScript, so run that file directly.
  const dir = mkdtempSync(join(tmpdir(), 'solvex-stage6-'));
  try {
    const file = join(dir, 'candidate.mjs');
    writeFileSync(file, source);
    run = spawnSync(process.execPath, [file], limits);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const accepted = Boolean(run && run.status === 0 && !run.error);
const readMetric = async path => { try { const value = (await readFile(path, 'utf8')).trim(); return value === 'max' ? null : Number(value); } catch { return null; } };
const [memoryCurrent, memoryPeak, memoryLimit, memoryEvents] = await Promise.all([
  readMetric('/sys/fs/cgroup/memory.current'), readMetric('/sys/fs/cgroup/memory.peak'),
  readMetric('/sys/fs/cgroup/memory.max'), readFile('/sys/fs/cgroup/memory.events', 'utf8').catch(() => '')
]);
const eventCounts = new Map(memoryEvents.split('\n').filter(Boolean).map(line => {
  const [name, count] = line.trim().split(/\s+/);
  return [name, Number(count)];
}));
const oom = eventCounts.get('oom');
const oomKill = eventCounts.get('oom_kill');
const oomEvents = oom === undefined || oomKill === undefined ? null : oom + oomKill;
const stderr = (transpile.stderr ?? '') + (run?.stderr ?? '') + (transpile.error?.message ?? '') + (run?.error?.message ?? '');
const stdoutRaw = Buffer.from(run?.stdout ?? '');
const stdout = stdoutRaw.toString('utf8');
const receipt = {
  accepted,
  input_sha256: inputSha,
  exit_code: run ? run.status : (transpile.status ?? null),
  timed_out: transpile.error?.code === 'ETIMEDOUT' || run?.error?.code === 'ETIMEDOUT',
  stderr_sha256: createHash('sha256').update(stderr).digest('hex'),
  stdout_sha256: createHash('sha256').update(stdoutRaw).digest('hex'),
  stdout: stdout.length > 8192 ? stdout.slice(0, 8192) : stdout,
  cgroup_memory_current_bytes: memoryCurrent,
  cgroup_memory_peak_bytes: memoryPeak,
  cgroup_memory_limit_bytes: memoryLimit,
  cgroup_oom_events: oomEvents
};
// TEST_ONLY: generate an ephemeral Ed25519 identity inside this isolated
// verifier process. The private key never leaves the container and is never
// trusted for production release authorization.
const verifierId = randomUUID();
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const claims = {
  v: 1,
  issuer: 'SOLVEX_STAGE6_SANDBOX_TEST_VERIFIER',
  audience: 'SOLVEX_STAGE6_HOST_VALIDATOR',
  verifier_id: verifierId,
  verifier_profile: 'solvex-stage6-networkless-sandbox-verifier-v1',
  source_sha256: inputSha,
  accepted,
  exit_code: receipt.exit_code,
  timed_out: receipt.timed_out,
  cgroup_oom_events: receipt.cgroup_oom_events,
  verdict: accepted && receipt.timed_out === false && receipt.cgroup_oom_events === 0 ? 'ACCEPTED' : 'REJECTED',
  nonce: randomUUID(),
  iat: Math.floor(Date.now() / 1000)
};
const payload = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
const signature = sign(null, Buffer.from(payload, 'utf8'), privateKey).toString('base64url');
const attestation = {
  algorithm: 'Ed25519',
  verifier_id: verifierId,
  public_key_pem: publicKey.export({ type: 'spki', format: 'pem' }),
  payload,
  signature,
  key_scope: 'TEST_ONLY_EPHEMERAL; NOT_A_PRODUCTION_TRUST_ROOT'
};
process.stdout.write(JSON.stringify({ ...receipt, attestation }));
