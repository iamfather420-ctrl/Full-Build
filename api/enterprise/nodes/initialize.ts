import type { Request, Response } from "express";
import handler from "../_app.js";

export default function initialize(req: Request, res: Response) {
  const url = new URL(req.url ?? "/", "http://localhost");
  req.url = `/api/enterprise/nodes/initialize${url.search}`;
  return handler(req, res);
}
