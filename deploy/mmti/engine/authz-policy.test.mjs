import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { readFileSync } from "node:fs";
import { decideDockerAuthz } from "./authz-policy.mjs";
import { validateEngineBind } from "./engine-bind.mjs";
import { startAuthzPlugin } from "./authz-plugin.mjs";

const IMAGE = "ghcr.io/iamfather420-ctrl/solvex-sandbox@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const NAME = "solvex-sandbox-b4e8d7b3-8a3c-4a5b-9a2a-1a4e2e2e8c10";
const options = { runnerCn: "solvex-guest-runner", allowlist: [IMAGE] };

const ANDROID_IMAGE = "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const ANDROID_NAME = "solvex-android-builder-b4e8d7b3-8a3c-4a5b-9a2a-1a4e2e2e8c10";
const androidOptions = {
  ...options,
  androidBuilderCn: "solvex-android-builder",
  androidBuilderAllowlist: [ANDROID_IMAGE],
};
function androidBuilder(over = {}) {
  return {
    user: "solvex-android-builder",
    userAuthNMethod: "TLS",
    requestMethod: "GET",
    requestURI: "/v1.47/info",
    ...over,
  };
}
function androidCreateBody(over = {}) {
  return {
    Image: ANDROID_IMAGE,
    User: "65534:65534",
    HostConfig: {
      NetworkMode: "none",
      IpcMode: "private",
      CgroupnsMode: "private",
      Privileged: false,
      ReadonlyRootfs: true,
      Init: true,
      CapDrop: ["ALL"],
      SecurityOpt: ["no-new-privileges:true"],
      Memory: 8 * 1024 * 1024 * 1024,
      MemorySwap: 8 * 1024 * 1024 * 1024,
      NanoCpus: 4_000_000_000,
      PidsLimit: 256,
      Tmpfs: {
        "/tmp": "rw,noexec,nosuid,nodev,size=16m",
        "/workspace": "rw,exec,nosuid,nodev,uid=65534,gid=65534,mode=0700,size=4294967296",
      },
      ...over,
    },
  };
}

function runner(over = {}) {
  return {
    user: "solvex-guest-runner",
    userAuthNMethod: "TLS",
    requestMethod: "GET",
    requestURI: "/v1.47/info",
    ...over,
  };
}

function createBody(over = {}) {
  return {
    Image: IMAGE,
    User: "65534:65534",
    HostConfig: {
      NetworkMode: "none",
      IpcMode: "private",
      CgroupnsMode: "private",
      Privileged: false,
      ReadonlyRootfs: true,
      Init: true,
      CapDrop: ["ALL"],
      SecurityOpt: ["no-new-privileges:true"],
      Memory: 268435456,
      MemorySwap: 268435456,
      NanoCpus: 1_000_000_000,
      PidsLimit: 64,
      Tmpfs: { "/tmp": "rw,noexec,nosuid,nodev,size=16m" },
      ...over,
    },
  };
}

test("runner may read engine identity and the pinned sandbox image only", () => {
  assert.equal(decideDockerAuthz(runner(), options).allow, true);
  const encoded = encodeURIComponent(IMAGE);
  assert.equal(decideDockerAuthz(runner({ requestURI: `/v1.47/images/${encoded}/json` }), options).allow, true);
  assert.equal(decideDockerAuthz(runner({ requestURI: "/v1.47/images/docker.io/library/alpine:latest/json" }), options).msg, "IMAGE_INSPECT_NOT_ALLOWLISTED");
});

test("runner may create only a named isolated sandbox container", () => {
  const decision = decideDockerAuthz(runner({
    requestMethod: "POST",
    requestURI: `/v1.47/containers/create?name=${NAME}`,
    requestBody: Buffer.from(JSON.stringify(createBody())).toString("base64"),
  }), options);
  assert.equal(decision.allow, true);
  assert.equal(decideDockerAuthz(runner({
    requestMethod: "POST",
    requestURI: `/v1.47/containers/${NAME}/start`,
  }), options).allow, true);
  assert.equal(decideDockerAuthz(runner({
    requestMethod: "POST",
    requestURI: `/v1.47/containers/${NAME}/kill?signal=KILL`,
  }), options).allow, true);
  assert.equal(decideDockerAuthz(runner({
    requestMethod: "DELETE",
    requestURI: `/v1.47/containers/${NAME}?force=1`,
  }), options).allow, true);
});


test("Android builder has a separate mTLS identity, image allowlist, container namespace, and bounded workspace", () => {
  const create = decideDockerAuthz(androidBuilder({
    requestMethod: "POST",
    requestURI: `/v1.47/containers/create?name=${ANDROID_NAME}`,
    requestBody: Buffer.from(JSON.stringify(androidCreateBody())).toString("base64"),
  }), androidOptions);
  assert.equal(create.allow, true, create.msg);
  assert.equal(decideDockerAuthz(androidBuilder({
    requestMethod: "POST", requestURI: `/v1.47/containers/${ANDROID_NAME}/start`,
  }), androidOptions).allow, true);
  assert.equal(decideDockerAuthz(androidBuilder({
    requestMethod: "GET", requestURI: `/v1.47/images/${encodeURIComponent(ANDROID_IMAGE)}/json`,
  }), androidOptions).allow, true);

  const overMemory = androidCreateBody({ Memory: 8 * 1024 * 1024 * 1024 + 1, MemorySwap: 8 * 1024 * 1024 * 1024 + 1 });
  assert.equal(decideDockerAuthz(androidBuilder({
    requestMethod: "POST", requestURI: `/v1.47/containers/create?name=${ANDROID_NAME}`,
    requestBody: overMemory,
  }), androidOptions).msg, "MEMORY_LIMIT_REQUIRED");

  const overCpu = androidCreateBody({ NanoCpus: 4_000_000_001 });
  assert.equal(decideDockerAuthz(androidBuilder({
    requestMethod: "POST", requestURI: `/v1.47/containers/create?name=${ANDROID_NAME}`,
    requestBody: overCpu,
  }), androidOptions).msg, "CPU_LIMIT_REQUIRED");

  const unsafeWorkspace = androidCreateBody();
  unsafeWorkspace.HostConfig.Tmpfs["/workspace"] = "rw,noexec,nosuid,nodev,uid=65534,gid=65534,mode=0700,size=4294967296";
  assert.equal(decideDockerAuthz(androidBuilder({
    requestMethod: "POST", requestURI: `/v1.47/containers/create?name=${ANDROID_NAME}`,
    requestBody: unsafeWorkspace,
  }), androidOptions).msg, "ANDROID_WORKSPACE_TMPFS_POLICY_REQUIRED");

  assert.equal(decideDockerAuthz(runner({
    requestMethod: "POST", requestURI: `/v1.47/containers/create?name=${ANDROID_NAME}`,
    requestBody: androidCreateBody(),
  }), options).allow, false);
  assert.equal(decideDockerAuthz(androidBuilder({
    requestMethod: "POST", requestURI: `/v1.47/containers/create?name=${NAME}`,
    requestBody: createBody(),
  }), androidOptions).allow, false);
  assert.equal(decideDockerAuthz(androidBuilder({
    requestMethod: "POST", requestURI: `/v1.47/containers/create?name=${ANDROID_NAME}`,
    requestBody: androidCreateBody({ NetworkMode: "bridge" }),
  }), androidOptions).msg, "NETWORK_MUST_BE_NONE");
});

test("runner cannot attach or create additional volumes or tmpfs mounts", () => {
  const attach = decideDockerAuthz(runner({
    requestMethod: "POST",
    requestURI: `/v1.47/containers/${NAME}/attach?stream=1&stdin=1&stdout=1&stderr=1`,
  }), options);
  assert.equal(attach.allow, true);
  const foreignAttach = decideDockerAuthz(runner({
    requestMethod: "POST",
    requestURI: "/v1.47/containers/untrusted-container/attach?stream=1",
  }), options);
  assert.equal(foreignAttach.allow, false);

  const extraTmpfs = createBody();
  extraTmpfs.HostConfig.Tmpfs["/var/lib/extra"] = "rw";
  assert.equal(decideDockerAuthz(runner({
    requestMethod: "POST",
    requestURI: `/v1.47/containers/create?name=${NAME}`,
    requestBody: extraTmpfs,
  }), options).msg, "ONLY_TMP_TMPFS_PATH_ALLOWED");

  const declaredVolume = createBody();
  declaredVolume.Volumes = { "/workspace": {} };
  assert.equal(decideDockerAuthz(runner({
    requestMethod: "POST",
    requestURI: `/v1.47/containers/create?name=${NAME}`,
    requestBody: declaredVolume,
  }), options).msg, "CONTAINER_VOLUMES_DENIED");

  const extraMount = createBody();
  extraMount.HostConfig.Mounts = [{ Type: "tmpfs", Target: "/workspace" }];
  assert.equal(decideDockerAuthz(runner({
    requestMethod: "POST",
    requestURI: `/v1.47/containers/create?name=${NAME}`,
    requestBody: extraMount,
  }), options).msg, "ONLY_TMP_TMPFS_MOUNT_ALLOWED");
});

test("runner cannot administer Daisy memory, images, networks, or exec", () => {
  const cases = [
    runner({ requestMethod: "GET", requestURI: "/v1.47/volumes/daisy-mmti-memory-data" }),
    runner({ requestMethod: "POST", requestURI: "/v1.47/images/create?fromImage=alpine" }),
    runner({ requestMethod: "POST", requestURI: "/v1.47/networks/create" }),
    runner({ requestMethod: "POST", requestURI: `/v1.47/containers/${NAME}/exec` }),
    runner({ requestMethod: "DELETE", requestURI: "/v1.47/containers/daisy-ai-os" }),
    runner({ requestMethod: "GET", requestURI: "/v1.47/containers/json" }),
  ];
  for (const item of cases) assert.equal(decideDockerAuthz(item, options).allow, false, item.requestURI);
  const mounted = createBody();
  mounted.HostConfig.Binds = ["daisy-mmti-memory-data:/var/lib/daisy-memory"];
  assert.equal(decideDockerAuthz(runner({
    requestMethod: "POST",
    requestURI: `/v1.47/containers/create?name=${NAME}`,
    requestBody: mounted,
  }), options).msg, "HOST_MOUNT_OR_DEVICE_DENIED");
  const privileged = createBody({ Privileged: true });
  assert.equal(decideDockerAuthz(runner({
    requestMethod: "POST",
    requestURI: `/v1.47/containers/create?name=${NAME}`,
    requestBody: privileged,
  }), options).msg, "PRIVILEGED_CONTAINERS_DENIED");
});

test("other TLS identities are denied and the local operator socket is not a runner credential", () => {
  assert.equal(decideDockerAuthz(runner({ user: "someone-else" }), options).msg, "TLS_IDENTITY_NOT_GUEST_RUNNER");
  assert.equal(decideDockerAuthz(runner({ user: "", userAuthNMethod: "" , requestMethod: "POST", requestURI: "/images/load" }), options).allow, true);
  assert.equal(decideDockerAuthz(runner({
    phase: "response",
    requestBody: Buffer.from("volume daisy-mmti-memory-data").toString("base64"),
  }), options).msg, "RESPONSE_LEAKS_PROTECTED_ENGINE_RESOURCE");
});

test("engine listener must be a private TLS port", () => {
  assert.equal(validateEngineBind("10.8.0.4:2376").ok, true);
  assert.equal(validateEngineBind("[fd00:1:2::8]:2376").ok, true);
  assert.equal(validateEngineBind("0.0.0.0:2376").reason, "ENGINE_BIND_MUST_BE_PRIVATE");
  assert.equal(validateEngineBind("10.8.0.4:2375").reason, "ENGINE_TLS_PORT_2376_REQUIRED");
  assert.equal(validateEngineBind("192.168.1.9:2376").ok, true);
  assert.equal(validateEngineBind("8.8.8.8:2376").reason, "ENGINE_BIND_MUST_BE_PRIVATE");
});

test("authorization plugin speaks the Docker plugin handshake", async () => {
  const dir = mkdtempSync(join(tmpdir(), "solvex-authz-"));
  const socketPath = join(dir, "authz.sock");
  const server = await startAuthzPlugin({ socketPath, runnerCn: "solvex-guest-runner", allowlist: [IMAGE], androidBuilderCn: "solvex-android-builder", androidBuilderAllowlist: [ANDROID_IMAGE] });
  try {
    const activate = await post(socketPath, "/Plugin.Activate", {});
    assert.deepEqual(activate.body.Implements, ["authz"]);
    const denied = await post(socketPath, "/AuthZPlugin.AuthZReq", {
      User: "solvex-guest-runner",
      UserAuthNMethod: "TLS",
      RequestMethod: "POST",
      RequestURI: "/v1.47/volumes/create",
    });
    assert.equal(denied.body.Allow, false);
  } finally {
    server.close();
  }
});

test("compose does not give Daisy or the quickjs worker the Docker socket", () => {
  const compose = readFileSync(new URL("../compose.yaml", import.meta.url), "utf8");
  assert.equal(compose.includes("/var/run/docker.sock"), false);
  assert.equal(compose.includes("privileged:"), false);
  assert.match(compose, /DOCKER_HOST:/);
});

function post(socketPath, path, body) {
  return new Promise((resolve, reject) => {
    const req = request({ socketPath, path, method: "POST" }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) }));
    });
    req.on("error", reject);
    req.end(JSON.stringify(body));
  });
}
