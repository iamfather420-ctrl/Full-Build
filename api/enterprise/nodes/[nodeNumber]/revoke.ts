import type { Request, Response } from "express";
import handler from "../../_app.js";

export default function revoke(req: Request, res: Response) {
  const url = new URL(req.url ?? "/", "http://localhost");
  const segments = url.pathname.split("/").filter(Boolean);
  const pathNodeNumber =
    segments.length >= 5 && segments[2] === "nodes" ? segments[3] : "";
  const nodeNumber = pathNodeNumber ||
    (typeof req.query.nodeNumber === "string" ? req.query.nodeNumber : "");
  if (!/^[1-5]$/.test(nodeNumber)) {
    res.status(400).json({ state: "INVALID_NODE_NUMBER" });
    return;
  }
  req.url = `/api/enterprise/nodes/${nodeNumber}/revoke${url.search}`;
  return handler(req, res);
}
