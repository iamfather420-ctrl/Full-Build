import { createHash, createHmac, randomUUID } from "node:crypto";

export const ENTERPRISE_ARTIFACT_MAX_BYTES = 20 * 1024 * 1024;
export type EnterpriseArtifactContentType =
  | "text/plain" | "application/json" | "application/zip" | "application/octet-stream";

export interface StoredEnterpriseArtifact {
  objectKey: string;
  storageProfile: string;
  artifactSha256: string;
  contentType: EnterpriseArtifactContentType;
  sizeBytes: number;
}

export interface EnterpriseArtifactStore {
  put(input: {
    tenantId: string; jobId: string; content: Uint8Array;
    contentType: EnterpriseArtifactContentType;
  }): Promise<StoredEnterpriseArtifact>;
  get(input: { tenantId: string; objectKey: string; expectedSha256: string }): Promise<Buffer>;
  putProblemObject(input: { tenantId: string; problemId: string; attachmentId: string; kind: "original" | "extracted"; content: Uint8Array; contentType: string }): Promise<{ objectKey: string; sha256: string; sizeBytes: number }>;
  getProblemObject(input: { tenantId: string; problemId: string; attachmentId: string; kind: "original" | "extracted"; objectKey: string; expectedSha256: string }): Promise<Buffer>;
  deleteProblemObject(input: { tenantId: string; problemId: string; attachmentId: string; kind: "original" | "extracted"; objectKey: string }): Promise<void>;
}

export class EnterpriseArtifactStoreUnavailable extends Error {
  constructor(message: string) { super(message); this.name = "EnterpriseArtifactStoreUnavailable"; }
}

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new EnterpriseArtifactStoreUnavailable(`Artifact storage is not configured: ${name}.`);
  return value;
}

function sha256(value: Uint8Array | string): string {
  return createHash("sha256").update(value).digest("hex");
}

function hmac(key: Buffer | string, value: string): Buffer {
  return createHmac("sha256", key).update(value, "utf8").digest();
}

function awsEncode(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, char =>
    `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

function signingKey(secret: string, date: string, region: string): Buffer {
  const dateKey = hmac(`AWS4${secret}`, date);
  const regionKey = hmac(dateKey, region);
  const serviceKey = hmac(regionKey, "s3");
  return hmac(serviceKey, "aws4_request");
}

function tenantPrefix(tenantId: string): string {
  if (!tenantId || tenantId.length > 128) throw new TypeError("Tenant identifier is invalid.");
  return `tenant-${sha256(tenantId).slice(0, 32)}`;
}

function objectPath(endpoint: URL, bucket: string, key: string): string {
  const base = endpoint.pathname.replace(/\/$/, "");
  return `${base}/${awsEncode(bucket)}/${key.split("/").map(awsEncode).join("/")}`;
}

/** Private S3-compatible object storage adapter. It never creates public ACLs or exposes bucket credentials. */
export function createS3EnterpriseArtifactStore(envPrefix = "SOLVEX_ENTERPRISE_ARTIFACT"): EnterpriseArtifactStore {
  if (!/^[A-Z0-9_]{1,80}$/.test(envPrefix)) throw new TypeError("Artifact storage environment prefix is invalid.");
  const endpoint = new URL(required(`${envPrefix}_S3_ENDPOINT`));
  if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
    throw new EnterpriseArtifactStoreUnavailable("Artifact endpoint must be a credential-free HTTPS origin.");
  }
  const bucket = required(`${envPrefix}_S3_BUCKET`);
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)) throw new EnterpriseArtifactStoreUnavailable("Artifact bucket name is invalid.");
  const region = required(`${envPrefix}_S3_REGION`);
  const accessKey = required(`${envPrefix}_S3_ACCESS_KEY_ID`);
  const secretKey = required(`${envPrefix}_S3_SECRET_ACCESS_KEY`);
  const profile = required(`${envPrefix}_STORAGE_PROFILE`);
  if (!/^[A-Za-z0-9._:-]{1,128}$/.test(profile)) throw new EnterpriseArtifactStoreUnavailable("Artifact storage profile identifier is invalid.");

  async function request(method: "PUT" | "GET" | "DELETE", key: string, body?: Buffer, contentType?: string): Promise<Response> {
    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
    const date = amzDate.slice(0, 8);
    const path = objectPath(endpoint, bucket, key);
    const payloadHash = sha256(body ?? Buffer.alloc(0));
    const canonicalHeaders = [
      ...(contentType ? [`content-type:${contentType.trim()}\n`] : []),
      `host:${endpoint.host.toLowerCase()}\n`,
      `x-amz-content-sha256:${payloadHash}\n`,
      `x-amz-date:${amzDate}\n`,
    ].join("");
    const signedHeaders = contentType
      ? "content-type;host;x-amz-content-sha256;x-amz-date"
      : "host;x-amz-content-sha256;x-amz-date";
    const canonicalRequest = [method, path, "", canonicalHeaders, signedHeaders, payloadHash].join("\n");
    const scope = `${date}/${region}/s3/aws4_request`;
    const stringToSign = [
      "AWS4-HMAC-SHA256", amzDate, scope, sha256(canonicalRequest),
    ].join("\n");
    const signature = createHmac("sha256", signingKey(secretKey, date, region))
      .update(stringToSign, "utf8").digest("hex");
    const authorization = `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
    const url = `${endpoint.origin}${path}`;
    const headers: Record<string, string> = {
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate,
      Authorization: authorization,
    };
    if (contentType) headers["content-type"] = contentType;
    return fetch(url, {
      method, headers, body: method === "PUT" && body ? new Uint8Array(body) : undefined,
      redirect: "error", signal: AbortSignal.timeout(15_000),
    });
  }

  return {
    async put(input) {
      const content = Buffer.from(input.content);
      if (content.length < 1 || content.length > ENTERPRISE_ARTIFACT_MAX_BYTES) {
        throw new TypeError("Artifact size must be between 1 byte and 20 MiB.");
      }
      if (!["text/plain", "application/json", "application/zip", "application/octet-stream"].includes(input.contentType)) {
        throw new TypeError("Artifact content type is not permitted.");
      }
      const jobId = input.jobId.toLowerCase();
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(jobId)) {
        throw new TypeError("Artifact job identifier is invalid.");
      }
      const objectKey = `${tenantPrefix(input.tenantId)}/jobs/${jobId}/artifacts/${randomUUID()}`;
      const artifactSha256 = sha256(content);
      const response = await request("PUT", objectKey, content, input.contentType);
      if (!response.ok) throw new EnterpriseArtifactStoreUnavailable(`Artifact object write failed with HTTP ${response.status}.`);
      return {
        objectKey, storageProfile: profile, artifactSha256,
        contentType: input.contentType, sizeBytes: content.length,
      };
    },
    async get(input) {
      if (!/^[a-f0-9]{64}$/.test(input.expectedSha256)) throw new TypeError("Expected artifact digest is invalid.");
      const prefix = `${tenantPrefix(input.tenantId)}/jobs/`;
      if (!input.objectKey.startsWith(prefix) || input.objectKey.includes("..") ||
          input.objectKey.includes("\\") || input.objectKey.startsWith("/")) {
        throw new EnterpriseArtifactStoreUnavailable("Artifact key is outside the authenticated tenant namespace.");
      }
      const response = await request("GET", input.objectKey);
      if (!response.ok) throw new EnterpriseArtifactStoreUnavailable(`Artifact object read failed with HTTP ${response.status}.`);
      const declaredLength = Number(response.headers.get("content-length") ?? "0");
      if (Number.isFinite(declaredLength) && declaredLength > ENTERPRISE_ARTIFACT_MAX_BYTES) {
        throw new EnterpriseArtifactStoreUnavailable("Artifact response exceeds the 20 MiB limit.");
      }
      const chunks: Buffer[] = [];
      let total = 0;
      if (!response.body) throw new EnterpriseArtifactStoreUnavailable("Artifact response body is missing.");
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        const part = Buffer.from(chunk);
        total += part.length;
        if (total > ENTERPRISE_ARTIFACT_MAX_BYTES) {
          throw new EnterpriseArtifactStoreUnavailable("Artifact response exceeds the 20 MiB limit.");
        }
        chunks.push(part);
      }
      const bytes = Buffer.concat(chunks, total);
      if (bytes.length < 1 || sha256(bytes) !== input.expectedSha256) {
        throw new EnterpriseArtifactStoreUnavailable("Artifact size or SHA-256 integrity check failed.");
      }
      return bytes;
    },
    async putProblemObject(input) {
      const uuid = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
      if (!uuid(input.problemId) || !uuid(input.attachmentId) || !["original", "extracted"].includes(input.kind)) throw new TypeError("Problem document identifiers are invalid.");
      if (!/^(application\/pdf|application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document|text\/(plain|csv)|image\/(png|jpeg|webp)|application\/octet-stream)$/.test(input.contentType)) throw new TypeError("Problem document content type is not permitted.");
      const bytes = Buffer.from(input.content);
      if (!bytes.length || bytes.length > ENTERPRISE_ARTIFACT_MAX_BYTES) throw new TypeError("Problem document object size is invalid.");
      const objectKey = `${tenantPrefix(input.tenantId)}/problems/${input.problemId.toLowerCase()}/supporting-documents/${input.attachmentId.toLowerCase()}/${input.kind}`;
      const digest = sha256(bytes);
      const response = await request("PUT", objectKey, bytes, input.contentType);
      if (!response.ok) throw new EnterpriseArtifactStoreUnavailable(`Problem document write failed with HTTP ${response.status}.`);
      return { objectKey, sha256: digest, sizeBytes: bytes.length };
    },
    async getProblemObject(input) {
      const expectedKey = `${tenantPrefix(input.tenantId)}/problems/${input.problemId.toLowerCase()}/supporting-documents/${input.attachmentId.toLowerCase()}/${input.kind}`;
      if (!/^[a-f0-9]{64}$/.test(input.expectedSha256) || input.objectKey !== expectedKey || input.objectKey.includes("..")) throw new EnterpriseArtifactStoreUnavailable("Problem document key or digest is invalid.");
      const response = await request("GET", expectedKey);
      if (!response.ok) throw new EnterpriseArtifactStoreUnavailable(`Problem document read failed with HTTP ${response.status}.`);
      const declaredLength = Number(response.headers.get("content-length") ?? "0");
      if (Number.isFinite(declaredLength) && declaredLength > 5 * 1024 * 1024) throw new EnterpriseArtifactStoreUnavailable("Problem document response exceeds the 5 MiB limit.");
      if (!response.body) throw new EnterpriseArtifactStoreUnavailable("Problem document response body is missing.");
      const chunks: Buffer[] = []; let total = 0;
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        const part = Buffer.from(chunk); total += part.length;
        if (total > 5 * 1024 * 1024) throw new EnterpriseArtifactStoreUnavailable("Problem document response exceeds the 5 MiB limit.");
        chunks.push(part);
      }
      const bytes = Buffer.concat(chunks, total);
      if (!bytes.length || sha256(bytes) !== input.expectedSha256) throw new EnterpriseArtifactStoreUnavailable("Problem document integrity check failed.");
      return bytes;
    },
    async deleteProblemObject(input) {
      const expectedKey = `${tenantPrefix(input.tenantId)}/problems/${input.problemId.toLowerCase()}/supporting-documents/${input.attachmentId.toLowerCase()}/${input.kind}`;
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.problemId) || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.attachmentId) || !["original", "extracted"].includes(input.kind) || input.objectKey !== expectedKey) throw new EnterpriseArtifactStoreUnavailable("Problem document key is invalid.");
      const response = await request("DELETE", expectedKey);
      if (!response.ok && response.status !== 404) throw new EnterpriseArtifactStoreUnavailable(`Problem document cleanup failed with HTTP ${response.status}.`);
    },
  };
}
