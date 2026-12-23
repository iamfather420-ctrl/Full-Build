import { timingSafeEqual } from 'node:crypto';
import { isToolId } from '../native-os/system-tools/SystemTools.ts';
import type { UnifiedDaisyAIOS } from '../native-os/UnifiedDaisyAIOS.ts';

export interface ApiResponse {
  status: number;
  body: Record<string, unknown>;
}

export class SovereignApiRouter {
  private readonly os: UnifiedDaisyAIOS;
  private readonly apiToken: string | null;

  constructor(os: UnifiedDaisyAIOS, options: { apiToken?: string | null } = {}) {
    this.os = os;
    this.apiToken = options.apiToken ?? null;
  }

  private authorize(authorization?: string): { ok: true } | { ok: false; status: number; message: string } {
    if (!this.apiToken) {
      return { ok: false, status: 503, message: 'DAISY_OS_API_TOKEN_NOT_CONFIGURED' };
    }
    const supplied = typeof authorization === 'string' && authorization.startsWith('Bearer ')
      ? authorization.slice(7)
      : '';
    const expectedBuffer = Buffer.from(this.apiToken);
    const suppliedBuffer = Buffer.from(supplied);
    const matches = expectedBuffer.length === suppliedBuffer.length
      && timingSafeEqual(expectedBuffer, suppliedBuffer);
    return matches
      ? { ok: true }
      : { ok: false, status: 401, message: 'AUTHENTICATION_REQUIRED' };
  }

  async handleRequest(
    route: string,
    method: string,
    body: Record<string, unknown> = {},
    authorization?: string,
  ): Promise<ApiResponse> {
    const verb = method.toUpperCase();

    if (verb === 'GET' && route === '/api/os/health') {
      const status = await this.os.status();
      return {
        status: 200,
        body: {
          ok: true,
          process: 'RUNNING',
          activation: status.runtime.activation,
          inference: status.inference.ready ? 'MODEL_READY' : 'MODEL_UNAVAILABLE',
        },
      };
    }

    if (verb === 'GET' && route === '/api/os/status') {
      return { status: 200, body: { ok: true, data: await this.os.status() } };
    }

    if (verb === 'GET' && route === '/api/os/audit') {
      const auth = this.authorize(authorization);
      if (!auth.ok) return { status: auth.status, body: { ok: false, error: auth.message } };
      return { status: 200, body: { ok: true, data: this.os.auditTail() } };
    }

    if (verb === 'POST' && route === '/api/os/tool') {
      const auth = this.authorize(authorization);
      if (!auth.ok) return { status: auth.status, body: { ok: false, error: auth.message } };
      if (!isToolId(body.tool)) {
        return { status: 400, body: { ok: false, error: 'READ_ONLY_TOOL_REQUIRED' } };
      }
      const args = body.args && typeof body.args === 'object' && !Array.isArray(body.args)
        ? body.args as Record<string, unknown>
        : {};
      const result = this.os.invokeTool(body.tool, args);
      return { status: result.ok ? 200 : 422, body: { ok: result.ok, data: result } };
    }

    if (verb === 'POST' && route === '/api/os/ask') {
      const auth = this.authorize(authorization);
      if (!auth.ok) return { status: auth.status, body: { ok: false, error: auth.message } };
      if (typeof body.prompt !== 'string' || !body.prompt.trim()) {
        return { status: 400, body: { ok: false, error: 'PROMPT_REQUIRED' } };
      }
      const result = await this.os.ask(body.prompt);
      return {
        status: result.status === 'OK' ? 200 : 503,
        body: { ok: result.status === 'OK', data: result },
      };
    }

    return { status: 404, body: { ok: false, error: 'NOT_FOUND', route } };
  }
}
