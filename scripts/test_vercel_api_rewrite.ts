import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const config = JSON.parse(read('../vercel.json'));

test('API routes are not rewritten to the static frontend', () => {
  const rewrites = config.rewrites as Array<{ source: string; destination: string }>;
  const spa = rewrites.findIndex((rule) => rule.destination === '/index.html');
  const health = rewrites.findIndex((rule) => rule.source === '/healthz' && rule.destination === '/api/healthz');
  assert.equal(rewrites[spa]?.source, '/((?!api/).*)');
  assert.equal(rewrites.some((rule) => rule.source === '/(.*)' || rule.source === '/api/(.*)'), false);
  assert.ok(health >= 0 && spa > health, 'the index.html rewrite must not come before /healthz');
});

test('Daisy remains isolated while customer APIs proxy through the Render Kinetic boundary', () => {
  const health = read('../api/healthz.ts');
  assert.ok(health.includes('payments_enabled: false'));
  assert.ok(!health.includes('[...path]'));

  const daisyWrappers = [
    ['../api/daisy/status.ts', '/api/daisy/status'],
    ['../api/daisy/chat.ts', '/api/daisy/chat'],
  ] as const;
  for (const [path, normalizedPath] of daisyWrappers) {
    const source = read(path);
    assert.ok(source.includes("'../_daisy-app.js'"), `${path} must delegate to the Daisy app`);
    assert.ok(source.includes(normalizedPath));
    assert.ok(source.includes('new URL(req.url'));
    assert.ok(!source.includes('[...path]'));
  }

  const enterpriseWrappers = [
    ['../api/enterprise/session.ts', '/api/enterprise/session'],
    ['../api/enterprise/problems.ts', '/api/enterprise/problems'],
  ] as const;
  for (const [path, normalizedPath] of enterpriseWrappers) {
    const source = read(path);
    assert.ok(source.includes('kineticProxy.js'), `${path} must use the shared Render proxy`);
    assert.ok(source.includes('proxyKineticRequest'));
    assert.ok(source.includes(normalizedPath));
    assert.ok(source.includes('new URL(req.url'));
    assert.ok(!source.includes('_daisy-app.js'));
    assert.ok(!source.includes('_app.js'));
  }

  const authWrappers = [
    '../api/login.ts',
    '../api/callback.ts',
    '../api/logout.ts',
    '../api/auth/tenant-session.ts',
    '../api/auth/[...path].ts',
    '../api/mobile-auth/[...path].ts',
  ] as const;
  for (const path of authWrappers) {
    const source = read(path);
    assert.ok(source.includes('kineticProxy.js'), `${path} must use the shared Render proxy`);
    assert.ok(source.includes('proxyKineticRequest'));
    assert.ok(!source.includes('_auth-app.js'));
  }

  const enterpriseCatchAll = read('../api/enterprise/[...path].ts');
  assert.ok(enterpriseCatchAll.includes('proxyKineticRequest'));
  assert.ok(enterpriseCatchAll.includes('ENTERPRISE_ROUTE_NOT_FOUND'));

  const proxy = read('../src/api/kineticProxy.ts');
  assert.ok(proxy.includes('solvex-kinetic-120-clone.onrender.com'), 'proxy host must remain pinned to the configured Render service');
  assert.ok(proxy.includes('headers.set("cookie", value)') || proxy.includes('headers.set(name, value)'), 'browser cookies must reach the same-origin upstream');
  assert.ok(proxy.includes('redirect: "manual"'), 'OIDC redirects must be returned to the browser, not followed server-side');
  assert.ok(proxy.includes('getSetCookie'), 'multiple session cookies must be preserved');
  assert.ok(proxy.includes('req.headers.host'), 'OIDC callback host must come from the routed request host');

  const daisyApp = read('../api/_daisy-app.ts');
  assert.ok(daisyApp.includes("import daisyVercelProxyRouter from '../src/api/DaisyVercelProxyRouter.js';"));
  assert.ok(!daisyApp.includes("from '../src/enterprise/http.js'"), 'Daisy bundle must not load enterprise persistence dependencies');
  assert.ok(!daisyApp.includes("app.use('/api/enterprise', enterpriseRouter)"));
  assert.ok(daisyApp.includes("if (process.env.SOLVEX_DEPLOYMENT_PROFILE !== 'enterprise')"),
    'Daisy proxy routes must remain disabled in the enterprise profile');

  const persistence = read('../src/enterprise/persistence.ts');
  assert.ok(!persistence.includes('import { neon } from "@neondatabase/serverless"'), 'Neon driver must not initialize while the session boundary boots');
  assert.ok(persistence.includes('await import("@neondatabase/serverless")'), 'Neon driver must load only on persistence calls');

  const enterprise = read('../src/enterprise/http.ts');
  assert.ok(enterprise.includes('req.isAuthenticated?.() === true'));
  assert.ok(enterprise.includes('hasVerifiedTenantSession'));
  assert.ok(enterprise.includes('tenantUserId: claims?.user_id'));
  assert.ok(enterprise.includes('if (!principal)'));
  assert.ok(enterprise.includes('res.status(401).json'));
  assert.ok(enterprise.includes('probeEnterpriseWorkerReadiness'), 'solution job creation must check worker readiness');
});
