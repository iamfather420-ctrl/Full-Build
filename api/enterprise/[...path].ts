import type { Request, Response } from "express";
import { proxyKineticRequest } from "../../src/api/kineticProxy.js";

/** Same-origin proxy to the Render enterprise API; never reimplements auth here. */
export default function enterprisePath(req: Request, res: Response) {
  const url = new URL(req.url ?? "/", "http://localhost");
  let path = url.pathname;
  const isPlaceholder = path.includes("[...path]");

  if (isPlaceholder || !path.startsWith("/api/enterprise/")) {
    const route = req.query.path;
    const segments = Array.isArray(route)
      ? route.map(String)
      : typeof route === "string"
        ? route.split("/").filter(Boolean)
        : [];
    if (segments.length) {
      const query = new URLSearchParams(url.search);
      query.delete("path");
      path = `/api/enterprise/${segments.map((part) => encodeURIComponent(part)).join("/")}`;
      req.url = `${path}${query.size ? `?${query.toString()}` : ""}`;
    } else if (isPlaceholder) {
      res.status(404).json({ state: "ENTERPRISE_ROUTE_NOT_FOUND" });
      return;
    } else {
      const suffix = path.replace(/^\/api\/enterprise\/?/, "").replace(/^\/+/, "");
      if (!suffix) {
        res.status(404).json({ state: "ENTERPRISE_ROUTE_NOT_FOUND" });
        return;
      }
      path = `/api/enterprise/${suffix}`;
      req.url = `${path}${url.search}`;
    }
  } else {
    req.url = `${path}${url.search}`;
  }

  const nodeAction = path.match(/^\/api\/enterprise\/nodes\/([^/]+)\/(invite|revoke)$/);
  if (nodeAction && !/^[1-5]$/.test(nodeAction[1])) {
    res.status(400).json({ state: "INVALID_NODE_NUMBER" });
    return;
  }
  return proxyKineticRequest(req, res);
}
