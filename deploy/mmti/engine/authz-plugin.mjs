import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { decideDockerAuthz } from "./authz-policy.mjs";

function listFromEnv(value) {
  return String(value ?? "").split(",").map((image) => image.trim()).filter(Boolean);
}
function allowlistFromEnv(env = process.env) {
  return listFromEnv(env.SOLVEX_ENGINE_SANDBOX_IMAGE_ALLOWLIST);
}
function androidBuilderAllowlistFromEnv(env = process.env) {
  return listFromEnv(env.SOLVEX_ENGINE_ANDROID_BUILDER_IMAGE_ALLOWLIST);
}

export function startAuthzPlugin({
  socketPath = "/run/docker/plugins/solvex-mmti-authz.sock",
  runnerCn = process.env.SOLVEX_ENGINE_RUNNER_CERT_CN || "solvex-guest-runner",
  allowlist = allowlistFromEnv(),
  androidBuilderCn = process.env.SOLVEX_ENGINE_ANDROID_BUILDER_CERT_CN || "solvex-android-builder",
  androidBuilderAllowlist = androidBuilderAllowlistFromEnv(),
} = {}) {
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      if (req.url === "/Plugin.Activate") {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ Implements: ["authz"] }));
        return;
      }
      let payload = {};
      try { payload = raw ? JSON.parse(raw) : {}; } catch { payload = {}; }
      const phase = req.url === "/AuthZPlugin.AuthZRes" ? "response" : "request";
      if (req.url !== "/AuthZPlugin.AuthZReq" && req.url !== "/AuthZPlugin.AuthZRes") {
        res.statusCode = 404;
        res.end(JSON.stringify({ Allow: false, Msg: "UNKNOWN_AUTHZ_ROUTE", Err: "" }));
        return;
      }
      const decision = decideDockerAuthz({
        user: payload.User,
        userAuthNMethod: payload.UserAuthNMethod,
        requestMethod: payload.RequestMethod,
        requestURI: payload.RequestURI,
        requestBody: payload.RequestBody ?? payload.ResponseBody,
        phase,
      }, { runnerCn, allowlist, androidBuilderCn, androidBuilderAllowlist });
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ Allow: decision.allow, Msg: decision.msg, Err: decision.allow ? "" : decision.msg }));
    });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(socketPath, () => resolve(server));
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const socketPath = process.env.SOLVEX_AUTHZ_SOCKET || "/run/docker/plugins/solvex-mmti-authz.sock";
  startAuthzPlugin({ socketPath }).catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
