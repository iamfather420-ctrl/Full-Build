import type { Request, Response } from "express";
import { proxyKineticRequest } from "../../src/api/kineticProxy.js";

/** Explicit same-origin entry point for tenant-scoped enterprise problem intake. */
export default function problems(req: Request, res: Response) {
  const url = new URL(req.url ?? "/", "http://localhost");
  req.url = `/api/enterprise/problems${url.search}`;
  return proxyKineticRequest(req, res);
}
