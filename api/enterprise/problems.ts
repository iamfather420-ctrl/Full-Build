import type { Request, Response } from 'express';
import handler from '../_daisy-app.js';

/**
 * Explicit Vercel function entry point for tenant-scoped enterprise intake.
 * The shared router enforces OIDC, active membership, tenant isolation,
 * validation, and fail-closed persistence for both GET and POST.
 */
export default function problems(req: Request, res: Response) {
  const url = new URL(req.url ?? '/', 'http://localhost');
  req.url = `/api/enterprise/problems${url.search}`;
  return handler(req, res);
}
