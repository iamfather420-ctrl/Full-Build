import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const config = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));

test('API routes are not rewritten to the static frontend', () => {
  const rewrites = config.rewrites as Array<{ source: string; destination: string }>;
  const spa = rewrites.findIndex((rule) => rule.destination === '/index.html');
  const health = rewrites.findIndex((rule) => rule.source === '/healthz' && rule.destination === '/api/healthz');
  assert.equal(rewrites[spa]?.source, '/((?!api/).*)');
  assert.equal(rewrites.some((rule) => rule.source === '/(.*)' || rule.source === '/api/(.*)'), false);
  assert.ok(health >= 0 && spa > health, 'the index.html rewrite must not come before /healthz');
});

test('explicit Daisy and enterprise API entry points normalize paths into the shared app', () => {
  const root = new URL('../api/', import.meta.url);
  const health = readFileSync(new URL('healthz.ts', root), 'utf8');
  assert.match(health, /payments_enabled: false/);
  assert.doesNotMatch(health, /\\[\\.\\.\\.path\\]/);

  const wrappers = [
    ['daisy/status.ts', '/api/daisy/status'],
    ['daisy/chat.ts', '/api/daisy/chat'],
    ['enterprise/session.ts', '/api/enterprise/session'],
    ['enterprise/problems.ts', '/api/enterprise/problems'],
  ] as const;

  for (const [rel, normalizedPath] of wrappers) {
    const source = readFileSync(new URL(rel, root), 'utf8');
    assert.match(source, /_daisy-app\\.js/);
    assert.ok(source.includes(normalizedPath), `${rel} must normalize to ${normalizedPath}`);
    assert.match(source, /new URL\\(req\\.url/);
    assert.doesNotMatch(source, /\\[\\.\\.\\.path\\]/);
  }

  const shared = readFileSync(new URL('_daisy-app.ts', root), 'utf8');
  assert.match(shared, /DaisyVercelProxyRouter\\.js/);
  assert.match(shared, /authMiddleware\\.js/);
  assert.match(shared, /enterpriseRouter/);
  assert.match(shared, /Always mount the enterprise router/);
  assert.match(shared, /app\\.use\\('\\/api\\/enterprise', enterpriseMod\\.enterpriseRouter\\)/);
  assert.doesNotMatch(shared, /if\\s*\\(\\s*authAvailable\\s*\\)/);
});
