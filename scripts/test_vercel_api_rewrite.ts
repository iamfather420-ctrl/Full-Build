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
  assert.ok(health.includes('payments_enabled: false'));
  assert.ok(!health.includes('[...path]'));

  const wrappers = [
    ['daisy/status.ts', '/api/daisy/status'],
    ['daisy/chat.ts', '/api/daisy/chat'],
    ['enterprise/session.ts', '/api/enterprise/session'],
    ['enterprise/problems.ts', '/api/enterprise/problems'],
  ] as const;

  for (const [rel, normalizedPath] of wrappers) {
    const source = readFileSync(new URL(rel, root), 'utf8');
    assert.ok(source.includes('_daisy-app.js'), `${rel} must delegate to the shared app`);
    assert.ok(source.includes(normalizedPath), `${rel} must normalize to ${normalizedPath}`);
    assert.ok(source.includes('new URL(req.url'), `${rel} must preserve query strings while normalizing`);
    assert.ok(!source.includes('[...path]'));
  }

  const shared = readFileSync(new URL('_daisy-app.ts', root), 'utf8');
  assert.ok(shared.includes("import { enterpriseRouter } from '../src/enterprise/http.js';"),
    'enterprise router must be statically imported into the Vercel function bundle');
  assert.ok(shared.includes("app.use('/enterprise', enterpriseRouter);"));
  assert.ok(shared.includes("app.use('/api/enterprise', enterpriseRouter);"));
  assert.ok(shared.includes('authMiddleware.js'));
  assert.ok(shared.includes("if (process.env.SOLVEX_DEPLOYMENT_PROFILE !== 'enterprise')"),
    'Daisy proxy routes must remain disabled in the enterprise profile');
  assert.ok(shared.includes("app.use('/api/daisy', daisyVercelProxyRouter);"),
    'Daisy routes must remain available in the non-enterprise profile');
  assert.ok(!shared.includes('ENTERPRISE_ROUTER_UNAVAILABLE'),
    'a missing statically imported enterprise module must fail the build, not become a runtime success-shaped fallback');

  const enterprise = readFileSync(new URL('../src/enterprise/http.ts', import.meta.url), 'utf8');
  assert.ok(enterprise.includes('req.isAuthenticated?.() === true'));
  assert.ok(enterprise.includes('hasVerifiedTenantSession'));
  assert.ok(enterprise.includes('tenantUserId: claims?.user_id'));
  assert.ok(enterprise.includes('if (!principal)'));
  assert.ok(enterprise.includes('res.status(401).json'));
});
