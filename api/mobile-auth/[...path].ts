import type { Request, Response } from "express";
import { proxyKineticRequest } from "../../src/api/kineticProxy.js";

export default function mobileAuthPath(req: Request, res: Response) {
  const url = new URL(req.url ?? "/", "http://localhost");
  let path = url.pathname;
  if (path.includes("[...path]") || !path.startsWith("/api/mobile-auth/")) {
    const route = req.query.path;
    const segments = Array.isArray(route) ? route.map(String) : typeof route === "string" ? route.split("/").filter(Boolean) : [];
    if (!segments.length) {
      res.status(404).json({ state: "MOBILE_AUTH_ROUTE_NOT_FOUND" });
      return;
    }
    const query = new URLSearchParams(url.search);
    query.delete("path");
    path = `/api/mobile-auth/${segments.map((part) => encodeURIComponent(part)).join("/")}`;
    req.url = `${path}${query.size ? `?${query.toString()}` : ""}`;
  } else {
    req.url = `${path}${url.search}`;
  }
  return proxyKineticRequest(req, res);
}
