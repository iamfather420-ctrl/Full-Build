import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';

export interface SandboxLimits {
  timeoutMs?: number;
  memoryBytes?: number;
  cpuCount?: number;
  pidsLimit?: number;
  maxOutputBytes?: number;
  workspaceBytes?: number;
  fileSizeBytes?: number;
  openFilesLimit?: number;
  dockerProfile?: "default" | "android" | "ios";
  /** Stage 6: remote mTLS Docker is mandatory; local socket never counts. */
  requireRemoteDockerTls?: boolean;
}
export interface SandboxResult {
  passed: boolean;
  containerId: string;
  exitCode: number | null;
  timedOut: boolean;
  oomKilled: boolean;
  memoryLimitBytes: number;
  /** Container stdout only. Machine-readable receipts are parsed from here. */
  stdout: string;
  /** Container stderr only. Never parsed as a receipt. */
  stderr: string;
  /** Combined stdout+stderr for diagnostics only; never parse receipts from it. */
  output: string;
  error?: string;
  errorCode?: string;
}

/** Executes only in a digest-pinned, networkless, read-only Docker container.
 * Missing Docker, an unpinned image, timeout, OOM, or nonzero exit all fail closed.
 */
export function validateSandboxArgv(argv: string[]): void {
  if (!Array.isArray(argv) || argv.some(a => typeof a !== 'string' || a.length > 4096)) {
    throw new Error('Sandbox argv is invalid.');
  }
}

export class IsolatedExecutionSandbox {
  static async execute(image: string, argv: string[], input: string, limits: SandboxLimits = {}): Promise<SandboxResult> {
    if (!/^sha256:[a-f0-9]{64}$/i.test(image) && !/@sha256:[a-f0-9]{64}$/i.test(image)) throw new Error('Sandbox image must be pinned by immutable sha256 digest.');
    validateSandboxArgv(argv);
    const timeoutMs = Math.min(Math.max(limits.timeoutMs ?? 15_000, 100), 1_800_000);
    const memoryBytes = Math.min(Math.max(limits.memoryBytes ?? 256 * 1024 * 1024, 32 * 1024 * 1024), 8 * 1024 * 1024 * 1024);
    const cpuCount = Math.min(Math.max(limits.cpuCount ?? 1, 0.1), 8);
    const pidsLimit = Math.min(Math.max(Math.floor(limits.pidsLimit ?? 64), 8), 512);
    const maxOutputBytes = Math.min(Math.max(limits.maxOutputBytes ?? 256 * 1024, 1024), 128 * 1024 * 1024);
    const workspaceBytes = Math.min(Math.max(limits.workspaceBytes ?? 0, 0), 4 * 1024 * 1024 * 1024);
    const fileSizeBytes = Math.min(Math.max(limits.fileSizeBytes ?? 1024 * 1024, 1024 * 1024), 256 * 1024 * 1024);
    const openFilesLimit = Math.min(Math.max(Math.floor(limits.openFilesLimit ?? 64), 64), 4096);
    const androidProfile = limits.dockerProfile === "android";
    const iosProfile = limits.dockerProfile === "ios";
    const dockerHost = androidProfile ? process.env.SOLVEX_ANDROID_DOCKER_HOST
      : iosProfile ? process.env.SOLVEX_IOS_DOCKER_HOST
      : process.env.DOCKER_HOST;
    const dockerTlsVerify = androidProfile ? process.env.SOLVEX_ANDROID_DOCKER_TLS_VERIFY
      : iosProfile ? process.env.SOLVEX_IOS_DOCKER_TLS_VERIFY
      : process.env.DOCKER_TLS_VERIFY;
    const dockerCertPath = androidProfile ? process.env.SOLVEX_ANDROID_DOCKER_CERT_PATH
      : iosProfile ? process.env.SOLVEX_IOS_DOCKER_CERT_PATH
      : process.env.DOCKER_CERT_PATH;
    const name = (androidProfile ? 'solvex-android-builder-'
      : iosProfile ? 'solvex-ios-builder-'
      : 'solvex-sandbox-') + randomUUID();
    const dockerEnv = {
      PATH: process.env.PATH ?? '/usr/bin:/bin',
      ...(dockerHost ? { DOCKER_HOST: dockerHost } : {}),
      ...(dockerTlsVerify ? { DOCKER_TLS_VERIFY: dockerTlsVerify } : {}),
      ...(dockerCertPath ? { DOCKER_CERT_PATH: dockerCertPath } : {}),
    };
    if ((androidProfile || iosProfile) && (!dockerHost?.startsWith('tcp://') || dockerTlsVerify !== '1' || !dockerCertPath?.trim())) {
      throw new Error('Android builder requires its own tcp:// Docker endpoint and dedicated mutual-TLS certificate directory.');
    }
    if (limits.requireRemoteDockerTls && !dockerHost) {
      const e = new Error('Remote Docker host is not configured.') as Error & { code?: string };
      e.code = 'DOCKER_HOST_MISSING'; throw e;
    }
    if (dockerHost && (!dockerHost.startsWith('tcp://') || dockerTlsVerify !== '1' || !dockerCertPath?.trim())) {
      const e = new Error('Remote Docker requires tcp:// with mutual TLS verification and a certificate directory.') as Error & { code?: string };
      e.code = !dockerHost.startsWith('tcp://') ? 'DOCKER_HOST_INVALID'
        : dockerTlsVerify !== '1' ? 'DOCKER_TLS_VERIFY_MISSING' : 'TLS_CERT_MISSING';
      throw e;
    }
    if (dockerHost && dockerCertPath) {
      const { existsSync, statSync } = await import('node:fs');
      const { join } = await import('node:path');
      const ok = ['ca.pem', 'cert.pem', 'key.pem'].every(f => {
        try { const st = statSync(join(dockerCertPath, f)); return st.isFile() && st.size > 0; }
        catch { return false; }
      });
      if (!ok || !existsSync(dockerCertPath)) {
        const e = new Error('Docker TLS certificate bundle is missing or incomplete.') as Error & { code?: string };
        e.code = 'TLS_CERT_MISSING'; throw e;
      }
    }
    if ((androidProfile || iosProfile) && workspaceBytes < 1) {
      throw new Error('Android builder requires a bounded writable workspace.');
    }
    const args = ['run', '-i', '--init', '--name', name, '--network=none', '--ipc=private', '--cgroupns=private', '--restart=no', '--read-only', '--memory', String(memoryBytes),
      '--memory-swap', String(memoryBytes), '--cpus', String(cpuCount), '--pids-limit', String(pidsLimit),
      '--ulimit', `nofile=${openFilesLimit}:${openFilesLimit}`, '--ulimit', `fsize=${fileSizeBytes}:${fileSizeBytes}`, '--ulimit', 'core=0:0',
      '--user', '65534:65534', '--cap-drop=ALL', '--security-opt=no-new-privileges',
      '--tmpfs', '/tmp:rw,noexec,nosuid,nodev,size=16m',
      ...(workspaceBytes > 0 ? ['--tmpfs', `/workspace:rw,exec,nosuid,nodev,uid=65534,gid=65534,mode=0700,size=${workspaceBytes}`] : []),
      '--pull=never', image, ...argv];
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let overflow = false;
    let exitCode: number | null = null;
    try {
      await new Promise<void>((resolve, reject) => {
        const child = spawn('docker', args, { stdio: ['pipe', 'pipe', 'pipe'], env: dockerEnv });
        let killRequested = false;
        const terminateContainer = () => {
          if (killRequested) return;
          killRequested = true;
          const killer = spawn('docker', ['kill', '--signal=KILL', name], { stdio: 'ignore', env: dockerEnv });
          killer.on('error', () => child.kill('SIGKILL'));
          killer.on('close', () => child.kill('SIGKILL'));
        };
        const timer = setTimeout(() => { timedOut = true; terminateContainer(); }, timeoutMs);
        const append = (stream: 'stdout' | 'stderr') => (chunk: Buffer) => {
          if (Buffer.byteLength(stdout) + Buffer.byteLength(stderr) + chunk.length > maxOutputBytes) {
            overflow = true; terminateContainer(); return;
          }
          if (stream === 'stdout') stdout += chunk.toString('utf8');
          else stderr += chunk.toString('utf8');
        };
        child.stdout.on('data', append('stdout'));
        child.stderr.on('data', append('stderr'));
        child.on('error', error => { clearTimeout(timer); reject(error); });
        child.on('close', code => { clearTimeout(timer); exitCode = code; resolve(); });
        child.stdin.end(input);
      });
    } catch (error) {
      return { passed: false, containerId: name, exitCode, timedOut, oomKilled: false, memoryLimitBytes: memoryBytes, stdout, stderr, output: stdout + stderr,
        error: error instanceof Error ? error.message : String(error), errorCode: 'DOCKER_UNREACHABLE' };
    }
    let oomKilled = false;
    try {
      const inspected = await new Promise<string>((resolve, reject) => {
        const child = spawn('docker', ['inspect', '--format', '{{.State.OOMKilled}}', name], { stdio: ['ignore', 'pipe', 'pipe'], env: dockerEnv });
        let data = ''; child.stdout.on('data', b => data += b.toString());
        child.on('error', reject); child.on('close', code => code === 0 ? resolve(data.trim()) : reject(new Error('docker inspect failed')));
      });
      oomKilled = inspected === 'true';
    } catch { /* container may not have been created; result remains failed */ }
    await new Promise<void>(resolve => {
      const child = spawn('docker', ['rm', '-f', name], { stdio: 'ignore', env: dockerEnv });
      child.on('error', () => resolve()); child.on('close', () => resolve());
    });
    const passed = exitCode === 0 && !timedOut && !oomKilled && !overflow;
    return { passed, containerId: name, exitCode, timedOut, oomKilled, memoryLimitBytes: memoryBytes, stdout, stderr, output: stdout + stderr,
      ...(!passed ? { error: timedOut ? 'Sandbox timeout' : oomKilled ? 'Sandbox memory limit exceeded' : overflow ? 'Sandbox output limit exceeded' : 'Sandbox command failed' } : {}) };
  }
}
