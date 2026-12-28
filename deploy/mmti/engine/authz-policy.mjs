/**
 * Docker AuthZ decisions for the dedicated MMTI engine.
 * TLS clients are fail-closed. Only the pinned guest-runner certificate
 * may perform sandbox lifecycle calls. The local operator socket is not a
 * TLS identity and must never be mounted into Daisy or the guest runner.
 */

const SANDBOX_NAME = /^solvex-sandbox-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ANDROID_BUILDER_NAME = /^solvex-android-builder-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DIGEST_ID = /^sha256:[a-f0-9]{64}$/i;
const DIGEST_REF = /@sha256:[a-f0-9]{64}$/i;
const FORBIDDEN_RESPONSE = ["daisy-mmti-memory-data", "/var/lib/daisy-memory", "docker.sock", "/var/run/docker.sock"];
const CONTAINER_ACTIONS = new Set(["attach", "start", "kill", "wait", "json", "logs"]);

function deny(msg) {
  return { allow: false, msg };
}

function allow() {
  return { allow: true, msg: "" };
}

function decodeBody(body) {
  if (body == null || body === "") return null;
  if (typeof body === "object" && !Buffer.isBuffer(body)) return body;
  const text = Buffer.isBuffer(body) ? body.toString("utf8") : String(body);
  const trimmed = text.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    try {
      return JSON.parse(Buffer.from(trimmed, "base64").toString("utf8"));
    } catch {
      return null;
    }
  }
}

function bodyText(body) {
  if (body == null) return "";
  if (typeof body === "object" && !Buffer.isBuffer(body)) return JSON.stringify(body);
  const text = Buffer.isBuffer(body) ? body.toString("utf8") : String(body);
  try {
    const decoded = Buffer.from(text, "base64").toString("utf8");
    if (decoded && FORBIDDEN_RESPONSE.some((marker) => decoded.includes(marker))) return decoded;
  } catch { /* keep the original representation */ }
  return text;
}

function route(uri) {
  const raw = String(uri ?? "");
  const hash = raw.indexOf("#");
  const noHash = hash === -1 ? raw : raw.slice(0, hash);
  const q = noHash.indexOf("?");
  const path = q === -1 ? noHash : noHash.slice(0, q);
  const query = q === -1 ? "" : noHash.slice(q + 1);
  const parts = path.split("/").filter(Boolean);
  if (/^v\d+\.\d+$/.test(parts[0] ?? "")) parts.shift();
  return { parts, params: new URLSearchParams(query) };
}

function listEmpty(value) {
  return value == null || (Array.isArray(value) && value.length === 0);
}

function imageAllowed(reference, allowlist, allowImageId = false) {
  let decoded = reference;
  try { decoded = decodeURIComponent(reference); } catch { return false; }
  if (!DIGEST_REF.test(decoded) && !(allowImageId && DIGEST_ID.test(decoded))) return false;
  return allowlist.has(decoded.toLowerCase());
}

function inspectImageName(parts) {
  if (parts[0] !== "images" || parts.at(-1) !== "json" || parts.length < 3) return null;
  return parts.slice(1, -1).join("/");
}

function runnerContainerAllowed(parts, method, namePattern = SANDBOX_NAME) {
  if (parts[0] !== "containers" || parts.length < 2) return false;
  let name = parts[1];
  try { name = decodeURIComponent(parts[1]); } catch { return false; }
  if (!namePattern.test(name)) return false;
  if (method === "DELETE" && parts.length === 2) return true;
  if (method === "GET" && parts.length === 3 && (parts[2] === "json" || parts[2] === "logs")) return true;
  if (method === "POST" && parts.length === 3 && CONTAINER_ACTIONS.has(parts[2])) return true;
  return false;
}

function createAllowed(parts, params, body, allowlist, profile = "runner") {
  const android = profile === "android";
  const namePattern = android ? ANDROID_BUILDER_NAME : SANDBOX_NAME;
  const maxMemory = android ? 8 * 1024 * 1024 * 1024 : 2 * 1024 * 1024 * 1024;
  const maxCpuNano = (android ? 4 : 2) * 1_000_000_000;
  if (parts[0] !== "containers" || parts[1] !== "create" || parts.length !== 2) return deny("CONTAINER_CREATE_ROUTE_DENIED");
  const name = params.get("name") ?? "";
  if (!namePattern.test(name)) return deny(android ? "ANDROID_BUILDER_CONTAINER_NAME_REQUIRED" : "SANDBOX_CONTAINER_NAME_REQUIRED");
  if (!body || typeof body !== "object") return deny("CONTAINER_CREATE_BODY_REQUIRED");
  const image = typeof body.Image === "string" ? body.Image : "";
  if (!imageAllowed(image, allowlist, android)) return deny(android ? "ANDROID_BUILDER_IMAGE_NOT_ALLOWLISTED" : "SANDBOX_IMAGE_NOT_ALLOWLISTED");
  if (body.User !== "65534:65534") return deny("SANDBOX_USER_REQUIRED");
  const host = body.HostConfig;
  if (!host || typeof host !== "object") return deny("HOST_CONFIG_REQUIRED");
  if (host.Privileged === true) return deny("PRIVILEGED_CONTAINERS_DENIED");
  if (host.NetworkMode !== "none") return deny("NETWORK_MUST_BE_NONE");
  if (host.ReadonlyRootfs !== true) return deny("READONLY_ROOT_REQUIRED");
  if (host.IpcMode !== "private") return deny("IPC_MUST_BE_PRIVATE");
  if (host.CgroupnsMode !== "private") return deny("CGROUPNS_MUST_BE_PRIVATE");
  if (host.PidMode) return deny("PID_MODE_DENIED");
  if (host.Init !== true) return deny("INIT_REQUIRED");
  if (!Array.isArray(host.CapDrop) || !host.CapDrop.some((cap) => String(cap).toUpperCase() === "ALL")) return deny("CAP_DROP_ALL_REQUIRED");
  if (!listEmpty(host.CapAdd)) return deny("CAP_ADD_DENIED");
  const security = Array.isArray(host.SecurityOpt) ? host.SecurityOpt.map(String) : [];
  if (!security.some((opt) => opt === "no-new-privileges" || opt === "no-new-privileges:true")) return deny("NO_NEW_PRIVILEGES_REQUIRED");
  if (security.some((opt) => /unconfined|apparmor=unconfined|seccomp=unconfined|label:disable/i.test(opt))) return deny("SECURITY_OPT_WEAKENING_DENIED");
  if (body.Volumes != null && (typeof body.Volumes !== "object" || Array.isArray(body.Volumes) || Object.keys(body.Volumes).length > 0)) return deny("CONTAINER_VOLUMES_DENIED");
  if (!listEmpty(host.Binds) || !listEmpty(host.Devices) || !listEmpty(host.VolumesFrom) || !listEmpty(host.Links) || !listEmpty(host.ExtraHosts)) {
    return deny("HOST_MOUNT_OR_DEVICE_DENIED");
  }
  if (host.PublishAllPorts === true || (host.PortBindings && Object.keys(host.PortBindings).length > 0)) return deny("PUBLISHED_PORTS_DENIED");
  if (host.Sysctls && Object.keys(host.Sysctls).length > 0) return deny("SYSCTLS_DENIED");
  if (host.Runtime && host.Runtime !== "runc") return deny("CUSTOM_RUNTIME_DENIED");
  if (Array.isArray(host.MaskedPaths) && host.MaskedPaths.length === 0) return deny("MASKED_PATHS_CANNOT_BE_CLEARED");
  if (Array.isArray(host.ReadonlyPaths) && host.ReadonlyPaths.length === 0) return deny("READONLY_PATHS_CANNOT_BE_CLEARED");
  const memory = Number(host.Memory);
  const swap = Number(host.MemorySwap);
  const nanoCpus = Number(host.NanoCpus);
  const pidsLimit = Number(host.PidsLimit);
  if (!Number.isFinite(memory) || memory <= 0 || memory > maxMemory) return deny("MEMORY_LIMIT_REQUIRED");
  if (swap !== memory) return deny("SWAP_MUST_EQUAL_MEMORY");
  if (!Number.isFinite(nanoCpus) || nanoCpus <= 0 || nanoCpus > maxCpuNano) return deny("CPU_LIMIT_REQUIRED");
  if (!Number.isInteger(pidsLimit) || pidsLimit < 8 || pidsLimit > 256) return deny("PIDS_LIMIT_REQUIRED");
  const allowedTmpfs = android ? new Set(["/tmp", "/workspace"]) : new Set(["/tmp"]);
  if (!host.Tmpfs || typeof host.Tmpfs !== "object" || Array.isArray(host.Tmpfs) || Object.keys(host.Tmpfs).some((target) => !allowedTmpfs.has(target))) return deny(android ? "ANDROID_TMPFS_PATHS_INVALID" : "ONLY_TMP_TMPFS_PATH_ALLOWED");
  const tmpfs = host.Tmpfs["/tmp"];
  if (typeof tmpfs !== "string" || !/\bnoexec\b/.test(tmpfs) || !/\bnosuid\b/.test(tmpfs) || !/\bnodev\b/.test(tmpfs)) return deny("TMPFS_BOUNDARY_REQUIRED");
  if (android) {
    const workspace = host.Tmpfs["/workspace"];
    const size = typeof workspace === "string" ? Number(workspace.match(/(?:^|,)size=(\d+)(?:,|$)/)?.[1]) : NaN;
    if (typeof workspace !== "string" || !/\bexec\b/.test(workspace) || /\bnoexec\b/.test(workspace) ||
        !/\bnosuid\b/.test(workspace) || !/\bnodev\b/.test(workspace) ||
        !/\buid=65534\b/.test(workspace) || !/\bgid=65534\b/.test(workspace) ||
        !/\bmode=0700\b/.test(workspace) || !Number.isSafeInteger(size) || size < 1 || size > 4 * 1024 * 1024 * 1024) {
      return deny("ANDROID_WORKSPACE_TMPFS_POLICY_REQUIRED");
    }
  }
  if (host.Mounts != null) {
    if (!Array.isArray(host.Mounts) || host.Mounts.length > 1) return deny("MOUNTS_INVALID");
    for (const mount of host.Mounts) {
      if (!mount || mount.Type !== "tmpfs" || mount.Target !== "/tmp" || (mount.Source && mount.Source !== "") || mount.ReadOnly === true) return deny("ONLY_TMP_TMPFS_MOUNT_ALLOWED");
    }
  }
  const serialized = JSON.stringify(body).toLowerCase();
  if (serialized.includes("daisy-mmti-memory-data") || serialized.includes("/var/lib/daisy-memory") || serialized.includes("docker.sock")) {
    return deny("DAISY_OR_DOCKER_SOCKET_REFERENCE_DENIED");
  }
  return allow();
}

/**
 * @param {{ user?: string, userAuthNMethod?: string, requestMethod?: string, requestURI?: string, requestBody?: unknown, phase?: "request" | "response" }} request
 * @param {{ runnerCn?: string, allowlist?: string[] }} [options]
 */
export function decideDockerAuthz(request, options = {}) {
  const method = String(request?.requestMethod ?? "").toUpperCase();
  const tls = String(request?.userAuthNMethod ?? "").toUpperCase() === "TLS";
  const user = String(request?.user ?? "");
  const phase = request?.phase === "response" ? "response" : "request";
  if (!tls) return allow();
  const runnerCn = options.runnerCn ?? "solvex-guest-runner";
  const androidBuilderCn = options.androidBuilderCn ?? "solvex-android-builder";
  const android = user === androidBuilderCn;
  if (user !== runnerCn && !android) return deny("TLS_IDENTITY_NOT_AUTHORIZED");
  const allowlist = new Set(((android ? options.androidBuilderAllowlist : options.allowlist) ?? []).map((image) => String(image).toLowerCase()));
  if (allowlist.size === 0) return deny(android ? "ANDROID_BUILDER_ALLOWLIST_REQUIRED" : "SANDBOX_ALLOWLIST_REQUIRED");
  const { parts, params } = route(request?.requestURI);
  if (parts.length === 0) return deny("EMPTY_DOCKER_ROUTE");
  if (phase === "response" && FORBIDDEN_RESPONSE.some((marker) => bodyText(request?.requestBody).includes(marker))) {
    return deny("RESPONSE_LEAKS_PROTECTED_ENGINE_RESOURCE");
  }
  if (method === "GET" && parts.length === 1 && (parts[0] === "info" || parts[0] === "version" || parts[0] === "_ping")) return allow();
  const imageName = method === "GET" ? inspectImageName(parts) : null;
  if (imageName) return imageAllowed(imageName, allowlist, android) ? allow() : deny("IMAGE_INSPECT_NOT_ALLOWLISTED");
  const namePattern = android ? ANDROID_BUILDER_NAME : SANDBOX_NAME;
  if (runnerContainerAllowed(parts, method, namePattern)) return allow();
  if (phase === "request" && method === "POST") return createAllowed(parts, params, decodeBody(request?.requestBody), allowlist, android ? "android" : "runner");
  return deny("DOCKER_API_DENIED");
}

export function sandboxContainerNamePattern() {
  return SANDBOX_NAME;
}
