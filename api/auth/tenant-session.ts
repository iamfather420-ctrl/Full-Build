import type { Request, Response } from "express";
import { proxyKineticRequest } from "../../src/api/kineticProxy.js";

export default function handler(req: Request, res: Response) {
  const url = new URL(req.url ?? "/", "http://localhost");
  req.url = `/api/auth/tenant-session${url.search}`;
  return proxyKineticRequest(req, res);
}
