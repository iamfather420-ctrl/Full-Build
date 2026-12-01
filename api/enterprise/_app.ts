import express, { type NextFunction, type Request, type Response } from 'express';
import cookieParser from 'cookie-parser';
import { authMiddleware } from '../../artifacts/api-server/src/middlewares/authMiddleware.js';
import { enterpriseRouter } from '../../src/enterprise/http.js';

/**
 * Enterprise serverless entry point.
 * It mounts only the enterprise router.
 */
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '64kb', strict: true }));
app.use(cookieParser());
app.use((req, res, next) => {
  Promise.resolve(authMiddleware(req, res, next)).catch(next);
});
app.use('/api/enterprise', enterpriseRouter);
app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
  req.log?.error({ err }, 'Enterprise API request failed');
  if (!res.headersSent) res.status(500).json({ state: 'ENTERPRISE_REQUEST_FAILED' });
});

export { app as enterpriseApp };

export default function handler(req: Request, res: Response) {
  return app(req, res);
}
