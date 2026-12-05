import type { Request, Response } from "express";
import handler from "../../_app.js";

export default function invite(req: Request, res: Response) {
  const url = new URL(req.url ?? "/", "http://localhost");
  req.url = `/api/enterprise/nodes/${req.query.nodeNumber}/invite${url.search}`;
  return handler(req, res);
}
