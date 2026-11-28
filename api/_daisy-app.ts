import express from 'express';
import cookieParser from 'cookie-parser';
import type { Request, Response } from 'express';
import daisyVercelProxyRouter from '../src/api/DaisyVercelProxyRouter.js';

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '64kb', strict: true }));

app.get(['/healthz', '/api/healthz'], (_req, res) => {
  res.status(200).json({ status: 'ok', payments_enabled: false });
});

let prepared: Promise<void> | undefined;

async function prepare(): Promise<void> {
  try {
    const [{ authMiddleware }, authMod] = await Promise.all([
      import('../artifacts/api-server/src/middlewares/authMiddleware.js'),
      import('../artifacts/api-server/src/routes/auth_native.js'),
    ]);
    app.use(cookieParser());
    app.use((req, res, next) => {
      Promise.resolve(authMiddleware(req, res, next)).catch(next);
    });
    app.use(authMod.default);
  } catch {
    // Authentication remains unavailable. Protected enterprise handlers below
    // remain mounted and reject every request without a verified principal.
  }

  // Always mount the enterprise router. Its own principal resolver requires
  // req.isAuthenticated(), a server-verified user, and matching signed tenant
  // claims. If OIDC initialization failed above, these routes return 401 rather
  // than disappearing as 404s. This does not bypass authentication.
  try {
    const enterpriseMod = await import('../src/enterprise/http.js');
    app.use('/enterprise', enterpriseMod.enterpriseRouter);
    app.use('/api/enterprise', enterpriseMod.enterpriseRouter);
  } catch {
    // If the enterprise module cannot load, expose an explicit unavailable
    // response rather than allowing a misleading Express/Vercel 404.
    app.use(['/enterprise', '/api/enterprise'], (_req, res) => {
      res.status(503).json({ state: 'ENTERPRISE_ROUTER_UNAVAILABLE' });
    });
  }

  // Enterprise profile intentionally does not expose Daisy proxy routes.
  // Daisy's activation/consensus gate remains mandatory for Daisy deployments.
  if (process.env.SOLVEX_DEPLOYMENT_PROFILE !== 'enterprise') {
    app.use('/daisy', daisyVercelProxyRouter);
    app.use('/api/daisy', daisyVercelProxyRouter);
  }
  app.use((err: unknown, req: Request, res: Response, _next: express.NextFunction) => {
    req.log?.error({ err }, 'SolveX API request failed');
    if (!res.headersSent) res.status(500).json({ error: 'API_REQUEST_FAILED' });
  });
}

export default async function handler(req: Request, res: Response) {
  prepared ??= prepare();
  await prepared;
  return app(req, res);
}
