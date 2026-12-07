import type { Request, Response } from "express";
import { proxyKineticRequest } from "../src/api/kineticProxy.js";

/** Same-origin Vercel API gateway for Render-owned auth and enterprise routes. */
export default function apiPath(req: Request, res: Response) {
  const url = new URL(req.url ?? "/", "http://localhost");
  let path = url.pathname;
  const isPlaceholder = path.includes("[...path]");

  if (isPlaceholder) {
    const route = req.query.path;
    const segments = Array.isArray(route)
      ? route.map(String)
      : typeof route === "string"
        ? route.split("/").filter(Boolean)
        : [];
    if (!segments.length) {
      res.status(404).json({ state: "API_ROUTE_NOT_FOUND" });
      return;
    }
    const query = new URLSearchParams(url.search);
    query.delete("path");
    path = `/api/${segments.map(part => encodeURIComponent(part)).join("/")}`;
    const queryString = query.toString();
    req.url = `${path}${queryString ? `?${queryString}` : ""}`;
  } else {
    if (!path.startsWith("/api/")) path = `/api/${path.replace(/^\/+/, "")}`;
    req.url = `${path}${url.search}`;
  }

  const allowed = path === "/api/login" ||
    path === "/api/callback" ||
    path === "/api/logout" ||
    path.startsWith("/api/auth/") ||
    path.startsWith("/api/mobile-auth/") ||
    path.startsWith("/api/enterprise/");
  if (!allowed) {
    res.status(404).json({ state: "API_ROUTE_NOT_FOUND" });
    return;
  }

  const nodeAction = path.match(/^\/api\/enterprise\/nodes\/([^/]+)\/(invite|revoke)$/);
  if (nodeAction && !/^[1-5]$/.test(nodeAction[1])) {
    res.status(400).json({ state: "INVALID_NODE_NUMBER" });
    return;
  }
  return proxyKineticRequest(req, res);
}
