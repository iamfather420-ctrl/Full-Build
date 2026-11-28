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

test('Daisy and enterprise API entry points use isolated app bundles', () => {
  const root = new URL('../api/', import.meta.url);
  const health = readFileSync(new URL('healthz.ts', root), 'utf8');
  assert.ok(health.includes('payments_enabled: false'));
  assert.ok(!health.includes('[...path]'));

  const daisyWrappers = [
    ['daisy/status.ts', '/api/daisy/status'],
    ['daisy/chat.ts', '/api/daisy/chat'],
  ] as const;
  for (const [rel, normalizedPath] of daisyWrappers) {
    const source = readFileSync(new URL(rel, root), 'utf8');
    assert.ok(source.includes("'../_daisy-app.js'"), `${rel} must delegate to the Daisy app`);
    assert.ok(source.includes(normalizedPath));
    assert.ok(source.includes('new URL(req.url'));
    assert.ok(!source.includes('[...path]'));
  }

  const enterpriseWrappers = [
    ['enterprise/session.ts', '/api/enterprise/session'],
    ['enterprise/problems.ts', '/api/enterprise/problems'],
  ] as const;
  for (const [rel, normalizedPath] of enterpriseWrappers) {
    const source = readFileSync(new URL(rel, root), 'utf8');
    assert.ok(source.includes("'./_app.js'"), `${rel} must delegate to the isolated enterprise app`);
    assert.ok(source.includes(normalizedPath));
    assert.ok(source.includes('new URL(req.url'));
    assert.ok(!source.includes('_daisy-app.js'));
  }

  const enterpriseApp = readFileSync(new URL('enterprise/_app.ts', root), 'utf8');
  assert.ok(enterpriseApp.includes("from '../../artifacts/api-server/src/middlewares/authMiddleware.js'"));
  assert.ok(enterpriseApp.includes("from '../../src/enterprise/http.js'"));
  assert.ok(enterpriseApp.includes("app.use('/api/enterprise', enterpriseRouter)"));
  assert.ok(enterpriseApp.includes('authMiddleware(req, res, next)'));

  const daisyApp = readFileSync(new URL('_daisy-app.ts', root), 'utf8');
  assert.ok(daisyApp.includes("import daisyVercelProxyRouter from '../src/api/DaisyVercelProxyRouter.js';"));
  assert.ok(!daisyApp.includes("from '../src/enterprise/http.js'"), 'Daisy bundle must not load enterprise persistence dependencies');
  assert.ok(!daisyApp.includes("app.use('/api/enterprise', enterpriseRouter)"));
  assert.ok(daisyApp.includes("if (process.env.SOLVEX_DEPLOYMENT_PROFILE !== 'enterprise')"),
    'Daisy proxy routes must remain disabled in the enterprise profile');

  const persistence = readFileSync(new URL('../src/enterprise/persistence.ts', import.meta.url), 'utf8');
  assert.ok(!persistence.includes('import { neon } from \"@neondatabase/serverless\"'), 'Neon driver must not initialize while the session boundary boots');
  assert.ok(persistence.includes('await import(\"@neondatabase/serverless\")'), 'Neon driver must load only on persistence calls');

  const enterprise = readFileSync(new URL('../src/enterprise/http.ts', import.meta.url), 'utf8');
  assert.ok(enterprise.includes('req.isAuthenticated?.() === true'));
  assert.ok(enterprise.includes('hasVerifiedTenantSession'));
  assert.ok(enterprise.includes('tenantUserId: claims?.user_id'));
  assert.ok(enterprise.includes('if (!principal)'));
  assert.ok(enterprise.includes('res.status(401).json'));
});
