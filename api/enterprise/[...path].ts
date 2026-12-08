import type { Request, Response } from "express";
import { proxyKineticRequest } from "../../src/api/kineticProxy.js";

/**
 * Vercel's nested enterprise route entrypoint. All authorization, tenant
 * resolution, persistence, and execution remain on the Render Kinetic service.
 * This handler is only a same-origin transport boundary.
 */
export default function enterprisePath(req: Request, res: Response) {
  const url = new URL(req.url ?? "/", "https://uarefake.com");
  const route = req.query.path;
  let path = url.pathname;

  if (path.includes("[...path]")) {
    const segments = Array.isArray(route)
      ? route.map(String)
      : typeof route === "string"
        ? route.split("/").filter(Boolean)
        : [];
    if (!segments.length) {
      res.setHeader("Cache-Control", "no-store");
      res.status(404).json({ state: "API_ROUTE_NOT_FOUND" });
      return;
    }
    path = `/api/enterprise/${segments.map(part => encodeURIComponent(part)).join("/")}`;
  } else if (!path.startsWith("/api/")) {
    path = `/api/enterprise/${path.replace(/^\\/+/, "")}`;
  }

  const normalized = path.replace(/\\/+$/, "");
  if (!normalized.startsWith("/api/enterprise/")) {
    res.setHeader("Cache-Control", "no-store");
    res.status(404).json({ state: "API_ROUTE_NOT_FOUND" });
    return;
  }

  const query = new URLSearchParams(url.search);
  query.delete("path");
  req.url = `${normalized}${query.size ? `?${query.toString()}` : ""}`;
  return proxyKineticRequest(req, res);
}
