import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const exists = (path: string) => existsSync(new URL(path, import.meta.url));
const config = JSON.parse(read('../vercel.json'));
const countApiFunctions = (directory: URL): number => readdirSync(directory, { withFileTypes: true }).reduce((total, entry) => {
  const path = new URL(entry.name + (entry.isDirectory() ? '/' : ''), directory);
  if (entry.isDirectory()) return total + countApiFunctions(path);
  return total + (/\\.(ts|js)$/.test(entry.name) ? 1 : 0);
}, 0);

test('API routes are not rewritten to the static frontend', () => {
  const rewrites = config.rewrites as Array<{ source: string; destination: string }>;
  const spa = rewrites.findIndex((rule) => rule.destination === '/index.html');
  const health = rewrites.findIndex((rule) => rule.source === '/healthz' && rule.destination === '/api/healthz');
  assert.equal(rewrites[spa]?.source, '/((?!api/).*)');
  assert.equal(rewrites.some((rule) => rule.source === '/(.*)' || rule.source === '/api/(.*)'), false);
  assert.equal(rewrites.some((rule) => rule.source === '/api/enterprise/:path*'), false,
    'enterprise routes must reach the shared API catch-all directly');
  assert.ok(health >= 0 && spa > health, 'the index.html rewrite must not come before /healthz');
  assert.ok(countApiFunctions(new URL('../api/', import.meta.url)) <= 12,
    'Vercel Hobby deployments must stay within the 12-function limit');
});

test('one shared API function proxies auth and enterprise routes without swallowing Daisy', () => {
  const health = read('../api/healthz.ts');
  assert.ok(health.includes('payments_enabled: false'));

  const gateway = read('../api/[...path].ts');
  assert.ok(gateway.includes('proxyKineticRequest'));
  assert.ok(gateway.includes('path === "/api/login"'));
  assert.ok(gateway.includes('path === "/api/callback"'));
  assert.ok(gateway.includes('path === "/api/logout"'));
  assert.ok(gateway.includes('path.startsWith("/api/auth/")'));
  assert.ok(gateway.includes('path.startsWith("/api/mobile-auth/")'));
  assert.ok(gateway.includes('path.startsWith("/api/enterprise/")'));
  assert.ok(!gateway.includes('daisyApp.js'), 'the Render gateway must not bundle Daisy');
  assert.ok(!gateway.includes('_daisy-app.js'));

  const removedRoutes = [
    '../api/login.ts',
    '../api/callback.ts',
    '../api/logout.ts',
    '../api/auth/tenant-session.ts',
    '../api/auth/[...path].ts',
    '../api/mobile-auth/[...path].ts',
    '../api/enterprise/problems.ts',
    '../api/enterprise/session.ts',
    '../api/_auth-app.ts',
    '../api/enterprise/_app.ts',
  ];
  for (const path of removedRoutes) assert.equal(exists(path), false, `${path} should not consume a separate Vercel function`);

  const nestedEnterpriseRoute = read('../api/enterprise/[...path].ts');
  assert.ok(nestedEnterpriseRoute.includes('proxyKineticRequest'));
  assert.ok(!nestedEnterpriseRoute.includes('AUTHENTICATED_TENANT_BOUNDARY_ACTIVE'),
    'the Vercel route must not create or assert an authenticated tenant boundary');

  const daisyCatchAll = read('../api/daisy/[...path].ts');
  assert.ok(daisyCatchAll.includes('_daisy-app.js'));
  assert.ok(daisyCatchAll.includes('new URL(req.url'));
  assert.ok(daisyCatchAll.includes('/api/daisy/'));

  const proxy = read('../src/api/kineticProxy.ts');
  assert.ok(proxy.includes('solvex-kinetic-120-clone.onrender.com'), 'proxy host must remain pinned to the configured Render service');
  assert.ok(proxy.includes('headers.set(name, value)'), 'browser cookies and authorization must reach the same-origin upstream');
  assert.ok(proxy.includes('redirect: "manual"'), 'OIDC redirects must be returned to the browser, not followed server-side');
  assert.ok(proxy.includes('browserFacingLocation'), 'Render locations must be rewritten before the browser sees them');
  assert.ok(proxy.includes('getSetCookie'), 'multiple session cookies must be preserved');
  assert.ok(proxy.includes('readRequestHeader(req, "host")'), 'OIDC callback host must come from the routed request host');
  assert.ok(proxy.includes('req.headers[name.toLowerCase()]'), 'proxy header reads must use the Vercel request headers object');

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
