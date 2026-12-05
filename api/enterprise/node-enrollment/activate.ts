import type { Request, Response } from "express";
import handler from "../_app.js";

export default function activate(req: Request, res: Response) {
  const url = new URL(req.url ?? "/", "http://localhost");
  req.url = `/api/enterprise/node-enrollment/activate${url.search}`;
  return handler(req, res);
}
