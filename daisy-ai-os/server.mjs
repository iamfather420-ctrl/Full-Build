import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SovereignApiRouter } from './src/api/ApiRouter.ts';
import { UnifiedDaisyAIOS } from './src/native-os/UnifiedDaisyAIOS.ts';

const PACKAGE_ROOT = path.dirname(fileURLToPath(import.meta.url));
const SECURITY_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
};

function sendJson(res, status, body) {
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
  });
  res.end(JSON.stringify(body));
}

async function readJsonBody(req, maxBytes = 16384) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw new Error('BODY_TOO_LARGE');
    chunks.push(chunk);
  }
  if (size === 0) return {};
  let value;
  try {
    value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new Error('INVALID_JSON');
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('JSON_OBJECT_REQUIRED');
  }
  return value;
}

export function createOsServer(options = {}) {
  const os = options.os ?? new UnifiedDaisyAIOS({
    root: options.root ?? PACKAGE_ROOT,
    platform: options.platform ?? 'linux',
    inferenceRuntime: options.inferenceRuntime,
  });
  const api = new SovereignApiRouter(os, {
    apiToken: options.apiToken ?? process.env.DAISY_OS_API_TOKEN ?? null,
  });

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const method = (req.method ?? 'GET').toUpperCase();

      if (method === 'GET' && ['/', '/index.html', '/daisy-os.html'].includes(url.pathname)) {
        try {
          const html = await readFile(path.join(PACKAGE_ROOT, 'public', 'daisy-os.html'), 'utf8');
          res.writeHead(200, {
            ...SECURITY_HEADERS,
            'Content-Type': 'text/html; charset=utf-8',
          });
          res.end(html);
        } catch {
          sendJson(res, 503, { ok: false, error: 'UI_ASSET_UNAVAILABLE' });
        }
        return;
      }

      if (url.pathname === '/api/daisy-internal/os/status' && method === 'GET') {
        const expected = options.proxySecret ?? process.env.DAISY_PROXY_SHARED_SECRET ?? '';
        const supplied = typeof req.headers['x-daisy-proxy-key'] === 'string' ? req.headers['x-daisy-proxy-key'] : '';
        const expectedBuffer = Buffer.from(expected);
        const suppliedBuffer = Buffer.from(supplied);
        if (expectedBuffer.length < 32) {
          sendJson(res, 503, { ok: false, error: 'DAISY_PROXY_SECRET_NOT_CONFIGURED' });
          return;
        }
        if (expectedBuffer.length !== suppliedBuffer.length || !timingSafeEqual(expectedBuffer, suppliedBuffer)) {
          sendJson(res, 401, { ok: false, error: 'DAISY_PROXY_AUTHENTICATION_REQUIRED' });
          return;
        }
        const snapshot = await os.status();
        sendJson(res, 200, { success: true, status: 'OK', data: {
          osName: snapshot.os_name,
          packageMode: snapshot.package_mode,
          activation: snapshot.activation_gate?.status ?? 'UNKNOWN',
          MMTAI: {
            name: snapshot.MMTAI?.name ?? 'Modular Multi-Track Autonomous Infrastructure',
            architecture: snapshot.MMTAI?.architecture ?? 'UNKNOWN',
            readiness: snapshot.MMTAI?.readiness ?? 'UNKNOWN',
            executionAuthorized: snapshot.MMTAI?.execution_boundary?.queue_admission_is_execution_authorization === true,
          },
          mmti: {
            mode: snapshot.mmti?.mode ?? 'UNKNOWN',
            status: snapshot.mmti?.status ?? 'UNKNOWN',
            dockerAuthority: snapshot.mmti?.docker_authority ?? 'UNKNOWN',
            tracks: Array.isArray(snapshot.mmti?.tracks) ? snapshot.mmti.tracks.map((track) => ({
              track: track.track, queued: track.queued, running: track.running,
            })) : [],
          },
          memory: {
            configured: snapshot.learning_bubble_store?.configured === true,
            status: snapshot.learning_bubble_store?.status ?? 'UNKNOWN',
            durability: snapshot.learning_bubble_store?.durability ?? 'UNKNOWN',
          },
          inference: { ready: snapshot.inference?.ready === true },
        } });
        return;
      }

      if (url.pathname === '/api/daisy-internal/os/ask' && method === 'POST') {
        const expected = options.proxySecret ?? process.env.DAISY_PROXY_SHARED_SECRET ?? '';
        const supplied = typeof req.headers['x-daisy-proxy-key'] === 'string' ? req.headers['x-daisy-proxy-key'] : '';
        const expectedBuffer = Buffer.from(expected);
        const suppliedBuffer = Buffer.from(supplied);
        if (expectedBuffer.length < 32) {
          sendJson(res, 503, { ok: false, error: 'DAISY_PROXY_SECRET_NOT_CONFIGURED' });
          return;
        }
        if (expectedBuffer.length !== suppliedBuffer.length || !timingSafeEqual(expectedBuffer, suppliedBuffer)) {
          sendJson(res, 401, { ok: false, error: 'DAISY_PROXY_AUTHENTICATION_REQUIRED' });
          return;
        }
        const tenantId = typeof req.headers['x-daisy-tenant-id'] === 'string' ? req.headers['x-daisy-tenant-id'] : '';
        if (!/^[A-Za-z0-9][A-Za-z0-9:_-]{0,127}$/.test(tenantId)) {
          sendJson(res, 400, { ok: false, error: 'DAISY_TENANT_SCOPE_REQUIRED' });
          return;
        }
        let body;
        try { body = await readJsonBody(req, 8192); }
        catch (error) {
          const code = error instanceof Error ? error.message : 'INVALID_REQUEST';
          sendJson(res, code === 'BODY_TOO_LARGE' ? 413 : 400, { ok: false, error: code });
          return;
        }
        if (typeof body.prompt !== 'string' || !body.prompt.trim() || body.prompt.length > 4000) {
          sendJson(res, 400, { ok: false, error: 'PROMPT_INVALID' });
          return;
        }
        const result = await os.askForTenant(body.prompt, tenantId);
        const recall = result.memory_recall && typeof result.memory_recall === 'object' ? result.memory_recall : {};
        const capture = result.learning_bubble_capture && typeof result.learning_bubble_capture === 'object' ? result.learning_bubble_capture : {};
        sendJson(res, result.status === 'OK' ? 200 : 503, {
          success: result.status === 'OK',
          status: result.status,
          ...(typeof result.text === 'string' ? { text: result.text } : {}),
          evidence_label: 'UNVERIFIED',
          tool_execution: 'NOT_PERFORMED',
          memory_recall: {
            status: typeof recall.status === 'string' ? recall.status : 'UNKNOWN',
            count: Number.isInteger(recall.count) ? recall.count : 0,
          },
          learning_bubble_capture: {
            status: typeof capture.status === 'string' ? capture.status : 'UNKNOWN',
            trainingEligibility: 'INELIGIBLE',
          },
        });
        return;
      }

      if (url.pathname.startsWith('/api/')) {
        let body = {};
        if (method === 'POST') {
          try {
            body = await readJsonBody(req);
          } catch (error) {
            const code = error instanceof Error ? error.message : 'INVALID_REQUEST';
            const status = code === 'BODY_TOO_LARGE' ? 413 : 400;
            sendJson(res, status, { ok: false, error: code });
            return;
          }
        }
        const result = await api.handleRequest(url.pathname, method, body, req.headers.authorization);
        sendJson(res, result.status, result.body);
        return;
      }

      sendJson(res, 404, { ok: false, error: 'NOT_FOUND' });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'INTERNAL_ERROR';
      sendJson(res, 500, { ok: false, error: message });
    }
  });

  return { server, os, api };
}

const isMain = process.argv[1]
  && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isMain) {
  const host = process.env.DAISY_OS_HOST ?? '127.0.0.1';
  if (host !== '127.0.0.1' && process.env.DAISY_OS_ALLOW_REMOTE !== 'true') {
    throw new Error('REMOTE_BIND_REQUIRES_DAISY_OS_ALLOW_REMOTE=true');
  }
  const port = Number(process.env.PORT ?? 3000);
  const { server } = createOsServer();
  server.listen(port, host, () => {
    process.stdout.write('[Daisy AI OS] local application shell listening on ' + host + ':' + port + '\n');
  });
  if (process.env.DAISY_MMTI_MEMORY_WORKER_ENABLED === 'true') {
    void import('../services/mmti-memory-worker.ts')
      .then(({ startDaisyMemoryWorker }) => startDaisyMemoryWorker())
      .then(worker => process.stdout.write('[Daisy MMTAI] recursive-processing rail ' + worker.status + '\n'))
      .catch(error => process.stderr.write('[Daisy MMTAI] recursive-processing rail blocked: ' +
        (error instanceof Error ? error.message : 'WORKER_START_FAILED') + '\n'));
  }
}
