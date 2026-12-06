import type { Request, Response } from "express";
import handler from "./_app.js";

/**
 * Single catch-all entry point for enterprise endpoints. Keeping nested
 * paths here avoids one serverless function per endpoint on Vercel Hobby.
 * The shared enterprise router retains authentication, tenant scoping,
 * purchase verification, signatures, and fail-closed enforcement.
 */
export default function enterprisePath(req: Request, res: Response) {
  const url = new URL(req.url ?? "/", "http://localhost");
  let path = url.pathname;

  // Normalize requests where the platform supplies only the catch-all
  // suffix rather than the complete /api/enterprise prefix.
  if (!path.startsWith("/api/enterprise/")) {
    const route = req.query.path;
    const segments = Array.isArray(route)
      ? route
      : typeof route === "string"
        ? [route]
        : [];
    path = segments.length
      ? `/api/enterprise/${segments.map((part) => encodeURIComponent(part)).join("/")}`
      : `/api/enterprise/${path.replace(/^\/+/, "")}`;
  }

  // Retain the original five-node boundary previously enforced by the
  // dedicated invite/revoke wrappers without creating extra functions.
  const nodeAction = path.match(/^\/api\/enterprise\/nodes\/([^/]+)\/(invite|revoke)$/);
  if (nodeAction && !/^[1-5]$/.test(nodeAction[1])) {
    res.status(400).json({ state: "INVALID_NODE_NUMBER" });
    return;
  }

  req.url = `${path}${url.search}`;
  return handler(req, res);
}
