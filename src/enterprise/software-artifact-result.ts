import {
  validateSoftwareArtifactManifest,
  verifySoftwareArtifactBytes,
  type SoftwareArtifactManifest,
} from "./software-artifact-contract.js";

const MAX_ARTIFACT_BYTES = 40 * 1024 * 1024;
const MAX_BASE64_CHARS = Math.ceil(MAX_ARTIFACT_BYTES / 3) * 4;

export interface SoftwareArtifactWorkerCandidate {
  manifest: SoftwareArtifactManifest;
  bytes: Buffer;
}

/**
 * Extracts the optional artifact candidate from the authenticated remote worker
 * result. The candidate remains untrusted until dispatch binding and persistence
 * checks pass in the control plane.
 */
export function extractSoftwareArtifactWorkerCandidate(
  result: Record<string, unknown>,
): SoftwareArtifactWorkerCandidate | null {
  const manifestInput = result.software_artifact_manifest;
  const encoded = result.software_artifact_bytes_base64;
  if (manifestInput === undefined && encoded === undefined) return null;
  if (manifestInput === undefined || typeof encoded !== "string" ||
      encoded.length === 0 || encoded.length > MAX_BASE64_CHARS ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) {
    throw new TypeError("Remote worker software artifact candidate is malformed or exceeds 40 MiB.");
  }
  const validation = validateSoftwareArtifactManifest(manifestInput, { maxBytes: MAX_ARTIFACT_BYTES });
  if (!validation.valid || !validation.manifest) {
    throw new TypeError("Remote worker software artifact manifest failed validation.");
  }
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.length < 1 || bytes.length > MAX_ARTIFACT_BYTES || bytes.toString("base64") !== encoded) {
    throw new TypeError("Remote worker software artifact bytes are not canonical base64 within the size limit.");
  }
  const integrity = verifySoftwareArtifactBytes(validation.manifest, bytes);
  if (!integrity.verified) {
    throw new TypeError("Remote worker software artifact bytes do not match the manifest digest and size.");
  }
  return { manifest: validation.manifest, bytes };
}
