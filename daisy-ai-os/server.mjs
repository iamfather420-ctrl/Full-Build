import { createServer } from 'node:http';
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
}
