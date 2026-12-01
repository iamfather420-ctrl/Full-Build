import type { Request, Response } from 'express';
import handler from './_app.js';

/**
 * Every enterprise path other than the explicit session and problems
 * functions. Review, job, evidence, readiness, and worker routes stay on
 * the enterprise app instead of the Daisy catch-all.
 */
export default function enterprisePath(req: Request, res: Response) {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const path = url.pathname.startsWith('/api/enterprise')
    ? url.pathname
    : `/api/enterprise/${url.pathname.replace(/^\/+/, '')}`;
  req.url = `${path}${url.search}`;
  return handler(req, res);
}
