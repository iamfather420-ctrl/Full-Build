import type { Request, Response } from 'express';
import handler from '../_daisy-app.js';

/**
 * Explicit Vercel function entry point for the authenticated enterprise
 * session boundary. Normalize the path before entering the shared Express app.
 */
export default function session(req: Request, res: Response) {
  const url = new URL(req.url ?? '/', 'http://localhost');
  req.url = `/api/enterprise/session${url.search}`;
  return handler(req, res);
}
