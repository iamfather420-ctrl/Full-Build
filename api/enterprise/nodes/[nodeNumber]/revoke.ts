import type { Request, Response } from "express";
import handler from "../../_app.js";

export default function revoke(req: Request, res: Response) {
  const url = new URL(req.url ?? "/", "http://localhost");
  req.url = `/api/enterprise/nodes/${req.query.nodeNumber}/revoke${url.search}`;
  return handler(req, res);
}
