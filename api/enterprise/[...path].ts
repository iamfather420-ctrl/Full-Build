import type { Request, Response } from "express";
import handler from "./_app.js";

/**
 * Single catch-all entry point for enterprise endpoints. Keeping nested
 * paths here avoids one serverless function per endpoint on Vercel Hobby.
 * The shared enterprise router retains all authentication, tenant scoping,
 * purchase verification, signature, and fail-closed enforcement.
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
    if (segments.length) {
      path = `/api/enterprise/${segments.map((part) => encodeURIComponent(part)).join("/")}`;
    } else {
      path = `/api/enterprise/${path.replace(/^\/+/, "")}`;
    }
  }

  const allowed =
    path === "/api/enterprise/nodes/mesh" ||
    path === "/api/enterprise/nodes/initialize" ||
    path === "/api/enterprise/node-enrollment/activate" ||
    /^\/api\/enterprise\/nodes\/[1-5]\/(invite|revoke)$/.test(path);

  // Existing enterprise APIs are also served by this catch-all. The narrow
  // node-route guard applies only to the newly exposed node endpoints.
  const nodeRoute =
    path.startsWith("/api/enterprise/nodes/") ||
    path === "/api/enterprise/node-enrollment/activate";
  if (nodeRoute && !allowed) {
    res.status(404).json({ state: "ENTERPRISE_ROUTE_NOT_FOUND" });
    return;
  }

  req.url = `${path}${url.search}`;
  return handler(req, res);
}
