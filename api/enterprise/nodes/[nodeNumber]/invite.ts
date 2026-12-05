import type { Request, Response } from "express";
import handler from "../../_app.js";

export default function invite(req: Request, res: Response) {
  const url = new URL(req.url ?? "/", "http://localhost");
  const match = url.pathname.match(/\\/nodes\\/([^/]+)\\/invite\\/?$/);
  const nodeNumber = match?.[1] ??
    (typeof req.query.nodeNumber === "string" ? req.query.nodeNumber : "");
  if (!/^\\d+$/.test(nodeNumber)) {
    res.status(400).json({ state: "INVALID_NODE_NUMBER" });
    return;
  }
  req.url = `/api/enterprise/nodes/${nodeNumber}/invite${url.search}`;
  return handler(req, res);
}
