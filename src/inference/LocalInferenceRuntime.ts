import { access, constants, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { verifyDaisyModelFile, VERIFIED_DAISY_GGUF } from './verifiedDaisyModel';
import {
  DEFAULT_INFERENCE_TIMEOUT_MS,
  InferenceMessage,
  InferenceRequest,
  InferenceResult,
  InferenceRuntime,
  InferenceRuntimeInfo,
  MAX_HISTORY_MESSAGES,
  MAX_MESSAGE_CHARS,
  MAX_PROMPT_CHARS,
} from './InferenceRuntime';

async function isExecutableFile(filePath: string): Promise<boolean> {
  try {
    const info = await stat(filePath);
    if (!info.isFile()) return false;
    await access(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function extractCompletion(stdout: string, prompt: string): string {
  const normalized = stdout
    .replace(/\u001b\[[0-9;]*[A-Za-z]/g, '')
    .replace(/\u0008/g, '')
    .replace(/\r/g, '');

  // A CLI that prints help/version diagnostics with exit code 0 is not a
  // language-model completion. Reject the whole response rather than
  // accidentally presenting setup text or echoed system instructions as Daisy.
  if (/^\s*(?:usage:\s*(?:llama|gguf)|llama\.cpp\s+version|error:\s*unknown argument)/im.test(normalized)) return '';

  const timingAt = normalized.search(/\n?\[ Prompt:/);
  const body = (timingAt >= 0 ? normalized.slice(0, timingAt) : normalized).trim();
  const normalizedPrompt = prompt.trimEnd();
  const candidates = ['> ' + normalizedPrompt, normalizedPrompt];
  let echoAt = -1;
  let echoLength = 0;
  for (const candidate of candidates) {
    if (!candidate) continue;
    const at = body.lastIndexOf(candidate);
    if (at > echoAt) {
      echoAt = at;
      echoLength = candidate.length;
    }
  }

  let region = body;
  if (echoAt >= 0) {
    region = body.slice(echoAt + echoLength);
  } else if (body.startsWith('> ')) {
    const lines = body.split('\n');
    const lastPrompt = lines.reduce((found, line, index) => line.trim().startsWith('>') ? index : found, -1);
    if (lastPrompt >= 0) region = lines.slice(lastPrompt + 1).join('\n');
  }

  const stopAt = region.indexOf('<|im_end|>');
  if (stopAt >= 0) region = region.slice(0, stopAt);
  const lines = region
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  // llama-cli writes this banner and a "> " echo to the same stdout as the
  // completion. Drop those lines only when other engine chrome is present, so a
  // model that itself emits the banner phrase is still visible to attestation.
  const engineChrome = lines.some((line) =>
    line.startsWith('>')
    || line.startsWith('[ Prompt:')
    || line.startsWith('build ')
    || line.startsWith('model ')
    || line.startsWith('ftype ')
    || line.startsWith('modalities ')
    || /^available commands:?$/i.test(line)
    || /^loading model/i.test(line)
    || /^exiting\.\.\.$/i.test(line)
    || /[▄▀█]/.test(line)
    || /^\/(?:regen|clear|read|glob|exit|help)\b/i.test(line));
  const completion = lines
    .filter((line) => line !== '>'
      && !line.startsWith('>')
      && !line.startsWith('[ Prompt:')
      && !line.startsWith('build ')
      && !line.startsWith('model ')
      && !line.startsWith('ftype ')
      && !line.startsWith('modalities ')
      && !/^\/(?:regen|clear|read|glob|exit|help)\b/i.test(line)
      && !/^available commands:?$/i.test(line)
      && !/^loading model/i.test(line)
      && !/^available commands/i.test(line)
      && !/^exiting\.\.\.$/i.test(line)
      && !/[▄▀█]/.test(line)
      && !(engineChrome && /^using custom system prompt$/i.test(line)))
    .join('\n')
    .trim();

  // If a partial/wrapped prompt echo survived extraction, fail closed. A
  // response must not expose Daisy's foundational instruction or user prompt.
  const flattenedPrompt = prompt.replace(/\s+/g, ' ').trim();
  const normalizedCompletion = completion.replace(/\s+/g, ' ').trim();
  const promptFingerprint = flattenedPrompt.slice(0, Math.min(48, flattenedPrompt.length));
  if (promptFingerprint.length >= 48 &&
      normalizedCompletion.toLowerCase().includes(promptFingerprint.toLowerCase())) return '';
  if (/^(?:usage:|available commands|build:|model:|ftype:|modalities:)/i.test(completion) ||
      /(?:--(?:model|prompt|help|ctx-size|n-predict|temperature|simple-io|no-display-prompt)\b|-h,\s*--help\b)/i.test(completion)) return '';
  return completion;
}

export function formatMessagesAsChatML(messages: readonly InferenceMessage[]): string {
  if (messages.length === 0) throw new Error('MESSAGES_REQUIRED');
  const serialized = messages.map((message) => {
    if (!message.content.trim()) throw new Error('EMPTY_MESSAGE_CONTENT');
    const content = message.content.replace(
      /<\|(?:im_start|im_end|im_sep)\|>/g,
      (token) => token.replace('<', '‹').replace('>', '›'),
    );
    return '<|im_start|>' + message.role + '\n' + content + '<|im_end|>';
  });
  return serialized.join('\n') + '\n<|im_start|>assistant\n';
}

export interface LocalChatPrompt {
  systemPrompt: string | null;
  prompt: string;
}

function earlierUserAsk(content: string): string {
  const parts = content.match(/[^.!?]+[.!?]+|[^.!?]+$/g)?.map((part) => part.trim()).filter(Boolean) ?? [];
  const last = parts.length > 0 ? parts[parts.length - 1] : content.trim();
  return last.replace(/^please\s+/i, '').replace(/[.!?]+$/g, '').slice(0, 180);
}

/**
 * Pass the canonical instruction separately to llama.cpp so its native
 * model chat template wraps it as a system message. Prior user text stays
 * in the user turn as one short context sentence. Assistant replies are not
 * copied back in: the pinned 135M model echoes them, and "User:" / "Assistant:"
 * labels are themselves rejected as transcript leakage.
 */
export function formatMessagesForLocalChat(messages: readonly InferenceMessage[]): LocalChatPrompt {
  if (messages.length === 0) throw new Error('MESSAGES_REQUIRED');
  const hasLeadingSystem = messages[0].role === 'system';
  if (messages.slice(hasLeadingSystem ? 1 : 0).some((message) => message.role === 'system')) {
    throw new Error('SYSTEM_MESSAGE_MUST_BE_FIRST');
  }
  const systemPrompt = hasLeadingSystem ? messages[0].content : null;
  const turns = hasLeadingSystem ? messages.slice(1) : messages;
  if (turns.length === 0 || turns[turns.length - 1].role !== 'user') {
    throw new Error('FINAL_USER_MESSAGE_REQUIRED');
  }
  const priorUsers = turns.slice(0, -1).filter((message) => message.role === 'user');
  const lastPrior = priorUsers.length > 0 ? priorUsers[priorUsers.length - 1] : null;
  const current = turns[turns.length - 1].content;
  return {
    systemPrompt,
    prompt: lastPrior
      ? 'Earlier turn: the user asked you to ' + earlierUserAsk(lastPrior.content) + '.\n\n' + current
      : current,
  };
}

export function createInferenceChildEnvironment(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const allowed = ['PATH', 'HOME', 'TMPDIR', 'TEMP', 'TMP', 'LANG', 'LC_ALL', 'SystemRoot', 'WINDIR', 'LD_LIBRARY_PATH', 'DAISY_LLAMA_CLI'];
  const child: NodeJS.ProcessEnv = {};
  for (const key of allowed) {
    const value = source[key];
    if (typeof value === 'string') child[key] = value;
  }
  child.DAISY_INFERENCE_OFFLINE = '1'; // Advisory only; this runtime does not enforce OS-level network isolation.
  return child;
}

function validateRequest(request: InferenceRequest): string | null {
  if (!request || !Array.isArray(request.messages) || request.messages.length === 0) {
    return 'Messages are required.';
  }
  if (request.messages.length > MAX_HISTORY_MESSAGES + 2) {
    return 'Message history exceeds the allowed size.';
  }
  let total = 0;
  for (const msg of request.messages) {
    if (!msg || typeof msg.content !== 'string' || !['system', 'user', 'assistant'].includes(msg.role)) {
      return 'Each message must include a valid role and string content.';
    }
    if (msg.content.length > MAX_MESSAGE_CHARS) {
      return 'A message exceeds the allowed size.';
    }
    total += msg.content.length;
  }
  if (total > MAX_PROMPT_CHARS) {
    return 'Combined prompt size exceeds the allowed limit.';
  }
  return null;
}

/**
 * Local first-party inference runtime.
 *
 * Requires:
 * - DAISY_MODEL_PATH: path to model weights (e.g. GGUF)
 * - DAISY_INFERENCE_ENGINE: path to a local CLI engine (e.g. llama-cli) that accepts
 *   --model, --prompt, --no-display-prompt, --simple-io, and prints completion text to stdout
 * - optional DAISY_MODEL_ID / DAISY_MODEL_VERSION for evidence labels
 *
 * Without both model and engine present and readable, every generate() call returns
 * MODEL_UNAVAILABLE / BLOCKED. No mock or third-party fallback is performed here.
 */
export class LocalInferenceRuntime implements InferenceRuntime {
  private readonly modelPath: string | null;
  private readonly enginePath: string | null;
  private readonly modelId: string | null;
  private readonly modelVersion: string | null;
  private ready = false;
  private probed = false;
  private checksumOk = false;
  private loadState: 'UNAVAILABLE' | 'CHECKSUM_MISMATCH' | 'LOADABLE' | 'READY' | 'INFERENCE_FAILED' = 'UNAVAILABLE';
  private observedSha256: string | null = null;

  constructor(options?: {
    modelPath?: string | null;
    enginePath?: string | null;
    modelId?: string | null;
    modelVersion?: string | null;
  }) {
    this.modelPath = options?.modelPath
      ?? process.env.DAISY_MODEL_PATH
      ?? null;
    this.enginePath = options?.enginePath
      ?? process.env.DAISY_INFERENCE_ENGINE
      ?? null;
    this.modelId = options?.modelId ?? process.env.DAISY_MODEL_ID ?? null;
    this.modelVersion = options?.modelVersion ?? process.env.DAISY_MODEL_VERSION ?? null;
  }

  getInfo(): InferenceRuntimeInfo {
    return {
      runtimeId: 'daisy-local-inference/v1',
      modelId: this.modelId,
      modelVersion: this.modelVersion,
      modelPath: this.modelPath,
      enginePath: this.enginePath,
      ready: this.ready,
      offlineCapable: false,
      notes: this.ready
        ? 'This process generated text from the pinned Daisy GGUF. Network isolation is not enforced here.'
        : `Load state ${this.loadState}. READY requires a non-empty completion from ${VERIFIED_DAISY_GGUF.release}.`,
    };
  }

  canAttempt(): boolean {
    return this.checksumOk;
  }

  publicStatus(): Omit<InferenceRuntimeInfo, 'modelPath' | 'enginePath'> & {
    loadState: 'UNAVAILABLE' | 'CHECKSUM_MISMATCH' | 'LOADABLE' | 'READY' | 'INFERENCE_FAILED';
    modelSha256: string | null;
    expectedSha256: string;
    release: string;
    activationAuthorized: false;
  } {
    const info = this.getInfo();
    return {
      runtimeId: info.runtimeId,
      modelId: info.modelId,
      modelVersion: info.modelVersion,
      ready: info.ready,
      offlineCapable: false,
      notes: info.notes,
      loadState: this.loadState,
      modelSha256: this.observedSha256,
      expectedSha256: VERIFIED_DAISY_GGUF.sha256,
      release: VERIFIED_DAISY_GGUF.release,
      activationAuthorized: false,
    };
  }

  isReady(): boolean {
    return this.ready;
  }

  /** Probe filesystem once (or again after configuration change). */
  async probe(): Promise<InferenceRuntimeInfo> {
    this.probed = true;
    const previouslyReady = this.ready;
    this.ready = false;
    this.checksumOk = false;
    this.observedSha256 = null;
    this.loadState = 'UNAVAILABLE';
    if (!this.modelPath || !this.enginePath) return this.getInfo();
    const engineOk = await isExecutableFile(path.resolve(this.enginePath));
    const check = await verifyDaisyModelFile(path.resolve(this.modelPath));
    this.observedSha256 = check.sha256;
    if (!check.ok) {
      if (engineOk && check.code === 'CHECKSUM_MISMATCH') this.loadState = 'CHECKSUM_MISMATCH';
      return this.getInfo();
    }
    if (!engineOk) return this.getInfo();
    this.checksumOk = true;
    this.ready = previouslyReady;
    this.loadState = previouslyReady ? 'READY' : 'LOADABLE';
    return this.getInfo();
  }

  async generate(request: InferenceRequest): Promise<InferenceResult> {
    const started = Date.now();
    if (!this.probed) await this.probe();

    const validationError = validateRequest(request);
    if (validationError) {
      return {
        status: 'MALFORMED_INPUT',
        runtimeId: 'daisy-local-inference/v1',
        modelId: this.modelId,
        modelVersion: this.modelVersion,
        durationMs: Date.now() - started,
        error: validationError,
        code: 'MALFORMED_INPUT',
      };
    }

    if (!this.checksumOk || !this.modelPath || !this.enginePath) {
      return {
        status: this.loadState === 'CHECKSUM_MISMATCH' ? 'BLOCKED' : 'MODEL_UNAVAILABLE',
        runtimeId: 'daisy-local-inference/v1',
        modelId: this.modelId,
        modelVersion: this.modelVersion,
        durationMs: Date.now() - started,
        error: this.loadState === 'CHECKSUM_MISMATCH'
          ? 'Model file does not match the verified Daisy GGUF checksum. No completion was generated.'
          : 'First-party model weights or inference engine are not available. No simulated reply was generated.',
        code: this.loadState === 'CHECKSUM_MISMATCH' ? 'CHECKSUM_MISMATCH' : 'FIRST_PARTY_MODEL_UNAVAILABLE',
      };
    }

    if (request.signal?.aborted) {
      return {
        status: 'CANCELLED',
        runtimeId: 'daisy-local-inference/v1',
        modelId: this.modelId,
        modelVersion: this.modelVersion,
        durationMs: Date.now() - started,
        error: 'Inference cancelled before start.',
        code: 'CANCELLED',
      };
    }

    const timeoutMs = request.timeoutMs ?? DEFAULT_INFERENCE_TIMEOUT_MS;
    const { systemPrompt, prompt } = formatMessagesForLocalChat(request.messages);

    try {
      const text = extractCompletion(await this.runEngine(prompt, systemPrompt, timeoutMs, request.maxOutputTokens ?? 64, request.temperature ?? 0, request.signal), prompt);
      if (!text.trim()) {
        this.ready = false;
        this.loadState = 'INFERENCE_FAILED';
        return {
          status: 'BLOCKED',
          runtimeId: 'daisy-local-inference/v1',
          modelId: this.modelId,
          modelVersion: this.modelVersion,
          durationMs: Date.now() - started,
          error: 'Local engine returned an empty completion.',
          code: 'EMPTY_LOCAL_COMPLETION',
        };
      }
      this.ready = true;
      this.loadState = 'READY';
      return {
        status: 'OK',
        text: text.trim(),
        runtimeId: 'daisy-local-inference/v1',
        modelId: this.modelId,
        modelVersion: this.modelVersion,
        durationMs: Date.now() - started,
      };
    } catch (err: unknown) {
      this.ready = false;
      this.loadState = 'INFERENCE_FAILED';
      const message = err instanceof Error ? err.message : 'Local inference failed.';
      const status =
        message.includes('TIMEOUT') ? 'TIMEOUT'
          : message.includes('CANCELLED') ? 'CANCELLED'
            : message.includes('RESOURCE') ? 'RESOURCE_EXHAUSTED'
              : 'BLOCKED';
      return {
        status,
        runtimeId: 'daisy-local-inference/v1',
        modelId: this.modelId,
        modelVersion: this.modelVersion,
        durationMs: Date.now() - started,
        error: message,
        code: status === 'TIMEOUT' ? 'INFERENCE_TIMEOUT' : 'LOCAL_INFERENCE_FAILED',
      };
    }
  }

  private async runEngine(prompt: string, systemPrompt: string | null, timeoutMs: number, maxOutputTokens: number, temperature: number, signal?: AbortSignal): Promise<string> {
    const tempDir = systemPrompt ? await mkdtemp(path.join(tmpdir(), 'daisy-inference-')) : null;
    const systemPromptPath = tempDir ? path.join(tempDir, 'system.txt') : null;
    if (systemPromptPath && systemPrompt) {
      await writeFile(systemPromptPath, systemPrompt, { encoding: 'utf8', mode: 0o600 });
    }

    return new Promise((resolve, reject) => {
      const engine = path.resolve(this.enginePath!);
      const model = path.resolve(this.modelPath!);
      const args = [
        '--model', model,
        '--prompt', prompt,
        '--max-tokens', String(maxOutputTokens),
        '--temperature', String(temperature),
      ];
      if (systemPromptPath) args.push('--system-prompt-file', systemPromptPath);
      const child = spawn(engine, args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        env: createInferenceChildEnvironment(),
      });

      let stdout = '';
      let stderr = '';
      let settled = false;
      const cleanup = () => tempDir
        ? rm(tempDir, { recursive: true, force: true }).catch(() => undefined)
        : Promise.resolve();

      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        void cleanup().finally(fn);
      };

      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        finish(() => reject(new Error('TIMEOUT: local inference exceeded the configured limit.')));
      }, timeoutMs);

      const onAbort = () => {
        child.kill('SIGKILL');
        finish(() => reject(new Error('CANCELLED: inference aborted by caller.')));
      };
      signal?.addEventListener('abort', onAbort, { once: true });

      child.stdout?.on('data', (chunk: Buffer) => {
        stdout += chunk.toString('utf8');
        if (stdout.length > 2_000_000) {
          child.kill('SIGKILL');
          finish(() => reject(new Error('RESOURCE_EXHAUSTED: completion exceeded size limit.')));
        }
      });
      child.stderr?.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf8');
        if (stderr.length > 1_000_000) {
          child.kill('SIGKILL');
          finish(() => reject(new Error('RESOURCE_EXHAUSTED: inference diagnostics exceeded size limit.')));
        }
      });
      child.on('error', (err) => {
        finish(() => reject(new Error('LOCAL_ENGINE_ERROR: ' + err.message)));
      });
      child.on('close', (code) => {
        if (code === 0) {
          finish(() => resolve(stdout));
        } else {
          finish(() => reject(new Error(
            'LOCAL_ENGINE_EXIT_' + (code ?? 'null') + ': ' + (stderr.trim().slice(0, 500) || 'engine failed'),
          )));
        }
      });
    });
  }
}

let singleton: LocalInferenceRuntime | null = null;

export function getLocalInferenceRuntime(): LocalInferenceRuntime {
  if (!singleton) singleton = new LocalInferenceRuntime();
  return singleton;
}
