import type { Request, Response } from "express";
import { proxyKineticRequest } from "./_kinetic-proxy.js";

export default function logout(req: Request, res: Response) {
  const url = new URL(req.url ?? "/", "http://localhost");
  req.url = `/api/logout${url.search}`;
  return proxyKineticRequest(req, res);
}
