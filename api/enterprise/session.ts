import type { Request, Response } from "express";
import { proxyKineticRequest } from "../../src/api/kineticProxy.js";

/** Explicit same-origin entry point for the authenticated enterprise session boundary. */
export default function session(req: Request, res: Response) {
  const url = new URL(req.url ?? "/", "http://localhost");
  req.url = `/api/enterprise/session${url.search}`;
  return proxyKineticRequest(req, res);
}
