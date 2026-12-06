import { createHash } from "node:crypto";

type JsonRecord = Record<string, unknown>;
type FieldType = "string" | "number" | "integer" | "boolean" | "object" | "array";

export class UniversalConnectorError extends Error {
  constructor(message: string) { super(message); this.name = "UniversalConnectorError"; }
}

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function digest(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function safePath(path: unknown, label: string): string[] {
  if (typeof path !== "string" || path.length === 0 || path.length > 240) {
    throw new UniversalConnectorError(label + " must be a non-empty dot path.");
  }
  const parts = path.split(".");
  if (parts.length > 16 || parts.some((part) =>
    !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(part) ||
    ["__proto__", "prototype", "constructor"].includes(part)
  )) {
    throw new UniversalConnectorError(label + " contains an unsafe path.");
  }
  return parts;
}

function readPath(value: unknown, path: string[]): unknown {
  let current = value;
  for (const part of path) {
    if (!isRecord(current) || !Object.prototype.hasOwnProperty.call(current, part)) return undefined;
    current = current[part];
  }
  return current;
}

function writePath(target: JsonRecord, path: string[], value: unknown): void {
  let current = target;
  for (const part of path.slice(0, -1)) {
    if (!Object.prototype.hasOwnProperty.call(current, part)) current[part] = {};
    if (!isRecord(current[part])) throw new UniversalConnectorError("MAPPING_PATH_COLLISION");
    current = current[part] as JsonRecord;
  }
  const final = path[path.length - 1];
  if (Object.prototype.hasOwnProperty.call(current, final)) {
    throw new UniversalConnectorError("DUPLICATE_TARGET_MAPPING");
  }
  current[final] = value;
}

function validateSchema(value: unknown, schema: unknown, label: string): void {
  if (!isRecord(schema) || schema.type !== "object") {
    throw new UniversalConnectorError(label + " schema must declare type=object.");
  }
  if (!isRecord(value)) throw new UniversalConnectorError(label + " payload must be an object.");
  const properties = isRecord(schema.properties) ? schema.properties : {};
  const required = Array.isArray(schema.required) ? schema.required : [];
  for (const field of required) {
    if (typeof field !== "string" || !Object.prototype.hasOwnProperty.call(value, field)) {
      throw new UniversalConnectorError(label + " required field missing: " + String(field));
    }
  }
  for (const [field, rule] of Object.entries(properties)) {
    if (!Object.prototype.hasOwnProperty.call(value, field) || value[field] === null) continue;
    if (!isRecord(rule) || typeof rule.type !== "string") {
      throw new UniversalConnectorError(label + " schema property rule is invalid: " + field);
    }
    const actual = value[field];
    const valid =
      rule.type === "string" ? typeof actual === "string" :
      rule.type === "number" ? typeof actual === "number" && Number.isFinite(actual) :
      rule.type === "integer" ? typeof actual === "number" && Number.isInteger(actual) :
      rule.type === "boolean" ? typeof actual === "boolean" :
      rule.type === "object" ? isRecord(actual) :
      rule.type === "array" ? Array.isArray(actual) : false;
    if (!valid) throw new UniversalConnectorError(label + " field type mismatch: " + field);
  }
}

export function previewUniversalConnector(input: {
  tenantId: string;
  connectorId: string;
  sourceSystem: string;
  targetSystem: string;
  sourceSchema: unknown;
  targetSchema: unknown;
  mapping: Array<{ from: string; to: string; required?: boolean }>;
  payload: unknown;
  idempotencyKey: string;
  credentialRef?: string;
}) {
  for (const [label, value, max] of [
    ["tenantId", input.tenantId, 128],
    ["connectorId", input.connectorId, 128],
    ["sourceSystem", input.sourceSystem, 128],
    ["targetSystem", input.targetSystem, 128],
    ["idempotencyKey", input.idempotencyKey, 200],
  ] as const) {
    if (typeof value !== "string" || !value.trim() || value.length > max) {
      throw new UniversalConnectorError(label + " is required and must be within its length limit.");
    }
  }
  if (input.sourceSystem === input.targetSystem) {
    throw new UniversalConnectorError("SOURCE_AND_TARGET_SYSTEMS_MUST_DIFFER");
  }
  if (!Array.isArray(input.mapping) || input.mapping.length === 0 || input.mapping.length > 128) {
    throw new UniversalConnectorError("MAPPING_MUST_CONTAIN_1_TO_128_FIELD_RULES");
  }
  validateSchema(input.payload, input.sourceSchema, "SOURCE");
  const output: JsonRecord = {};
  const seenTargets = new Set<string>();
  for (const rule of input.mapping) {
    if (!isRecord(rule)) throw new UniversalConnectorError("MAPPING_RULE_INVALID");
    const from = safePath(rule.from, "mapping.from");
    const to = safePath(rule.to, "mapping.to");
    const targetKey = to.join(".");
    if (seenTargets.has(targetKey)) throw new UniversalConnectorError("DUPLICATE_TARGET_MAPPING");
    seenTargets.add(targetKey);
    const value = readPath(input.payload, from);
    if (value === undefined || value === null) {
      if (rule.required === true) throw new UniversalConnectorError("REQUIRED_SOURCE_FIELD_MISSING: " + from.join("."));
      continue;
    }
    writePath(output, to, value);
  }
  validateSchema(output, input.targetSchema, "TARGET");
  const credentialRef = input.credentialRef?.trim() ?? "";
  if (credentialRef.length > 256) throw new UniversalConnectorError("CREDENTIAL_REFERENCE_TOO_LONG");
  const receipt = {
    contract: "SOLVEX_UNIVERSAL_CONNECTOR_PREVIEW_V1",
    state: "MAPPED_PREVIEW_ONLY",
    tenantId: input.tenantId,
    connectorId: input.connectorId,
    sourceSystem: input.sourceSystem,
    targetSystem: input.targetSystem,
    mappedPayload: output,
    mappingSha256: digest(input.mapping),
    sourcePayloadSha256: digest(input.payload),
    targetPayloadSha256: digest(output),
    idempotencyKeySha256: digest({ tenantId: input.tenantId, connectorId: input.connectorId, idempotencyKey: input.idempotencyKey }),
    authentication: credentialRef ? "CREDENTIAL_REFERENCE_DECLARED_NOT_RESOLVED" : "CREDENTIAL_REFERENCE_REQUIRED_FOR_LIVE_ADAPTER",
    externalSystemsContacted: false,
    persisted: false,
    productionWriteAuthorized: false,
    releaseAuthorized: false,
  } as const;
  return receipt;
}
