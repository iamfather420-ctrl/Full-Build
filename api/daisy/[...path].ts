import type { Request, Response } from "express";
import handler from "../../src/api/daisyApp.js";

export default function daisyPath(req: Request, res: Response) {
  const url = new URL(req.url ?? "/", "http://localhost");
  let path = url.pathname;
  if (path.includes("[...path]") || !path.startsWith("/api/daisy/")) {
    const route = req.query.path;
    const segments = Array.isArray(route)
      ? route.map(String)
      : typeof route === "string"
        ? route.split("/").filter(Boolean)
        : [];
    if (!segments.length) {
      res.status(404).json({ state: "DAISY_ROUTE_NOT_FOUND" });
      return;
    }
    const query = new URLSearchParams(url.search);
    query.delete("path");
    path = `/api/daisy/${segments.map(part => encodeURIComponent(part)).join("/")}`;
    const queryString = query.toString();
    req.url = `${path}${queryString ? `?${queryString}` : ""}`;
  } else {
    req.url = `${path}${url.search}`;
  }
  return handler(req, res);
}
