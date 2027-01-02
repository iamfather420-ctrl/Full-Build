import { randomBytes, timingSafeEqual } from "node:crypto";
import { parseProblemMultipart } from "./problem-document-multipart.js";
import { validateProblemDocumentBatch, prepareProblemDocument } from "./problem-documents.js";
import { createEnterpriseProblemWithSupportingDocuments, listEnterpriseProblemSupportingDocumentReceipts } from "./problem-document-persistence.js";
import { Router, type Request, type Response } from "express";
import { DaisyAuthEmailDelivery } from "../auth/DaisyAuthEmailDelivery.js";
import { activateBusinessNode, inviteBusinessNode, listBusinessNodes, revokeBusinessNode, BusinessNodeMeshUnavailable, issueNodePack, acceptNodeHeartbeat, acceptNodeMessage, readMeshControl, recordVerifiedSoftwarePurchase, readNodeInbox } from "./business-node-mesh.js";
import { createAgateNodeIdentityService } from "./agate-node-identity-runtime.js";
import { hasVerifiedTenantSession } from "../readiness/authorization.js";
import { projectEnterpriseCustomerEvidence } from "./customer-evidence.js";
import { createEnterpriseProblem, EnterprisePersistenceUnavailable, listEnterpriseProblems, probeEnterpriseDatabase, validateEnterpriseProblem } from "./persistence.js";
import {
  authorizeEnterpriseCustomerTrial,
  createEnterpriseSolutionJob,
  createEnterpriseSolutionProposal,
  getEnterpriseSolutionProposal,
  EnterpriseSolutionJobConflict,
  EnterpriseSolutionJobUnavailable,
  getEnterpriseSolutionJob,
  createEnterpriseCustomerGuestTestGrant,
  revokeEnterpriseCustomerGuestTestGrant,
  loadEnterpriseWorkItem,
  reserveEnterpriseSolutionJobDispatch,
  blockEnterpriseSolutionJobDispatch,
  getEnterpriseCustomerEvidence,
  isEnterpriseSolutionReviewer,
  reviewEnterpriseProblem,
  reviewEnterpriseSolutionJob,
  validateEnterpriseReview,
  validateEnterpriseSolutionReview,
  getEnterpriseSourceArtifactForVerifier,
  recordEnterpriseIntegrityAssessment,
  recordEnterpriseVerifierAttestation,
  reapStaleEnterpriseSolutionJob,
} from "./solution-jobs.js";
import {
  createNeonEnterpriseVerifierReplayStore,
  verifyEnterpriseVerifierAttestation,
  type EnterpriseVerifierTrust,
} from "./verifier-boundary.js";
import { dispatchEnterpriseSolutionJobRemote, ensureStage22ForVerifiedJob, enterpriseWorkerRemoteConfigured, probeEnterpriseWorkerReadiness, workerAuthorityBodyRejected, EnterpriseRemoteWorkerDispatchError } from "./worker.js";
import { extractEngineeringSpecFromText } from "./problem-intake-extraction.js";
import { createEnterpriseWorkerDispatchToken } from "./worker-dispatch-issuer.js";
import {
  approveMarketplaceCandidatePublication,
  listTenantMarketplaceCandidates,
  MarketplaceCatalogConflict,
  setMarketplaceCandidatePrice,
} from "./marketplace-catalog.js";
import { marketplaceLifecycleRouter } from "./marketplace-lifecycle-http.js";
import { getStage22Product, readStage22ProductBytes } from "./stage22-persistence.js";
import { createS3EnterpriseArtifactStore } from "./artifact-store.js";
import { verifyStage22ArtifactReadback } from "./stage22-wiring.js";
import { extractZipStoreEntry } from "./stage22-product.js";
import { nonprofitAdminRouter } from "./nonprofit-http.js";
import { irsFirstAdminRouter } from "./irs-first-http.js";

const RESOURCE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface EnterprisePrincipal {
  userId: string;
  tenantId: string;
  role: string;
}

/**
 * Resolve a business principal only from the server-verified OIDC session.
 * Never accepts tenant identity, role, or user identity from request bodies,
 * query parameters, or caller-supplied headers.
 */
export function resolveEnterprisePrincipal(req: Request): EnterprisePrincipal | null {
  const userId = req.user?.id;
  const claims = req.tenantClaims;
  const tenantId = typeof claims?.tenant_id === "string" ? claims.tenant_id : "";
  const role = typeof claims?.role === "string" ? claims.role : "";

  if (!hasVerifiedTenantSession({
    authenticated: req.isAuthenticated?.() === true,
    userId,
    tenantUserId: claims?.user_id,
  })) return null;

  if (!tenantId || !role) return null;
  return { userId: userId!, tenantId, role };
}

/**
 * Single-text intake (Phase 4 wiring): one natural-language submission is
 * extracted into the 17-section engineering spec deterministically; missing
 * essential content is a 400 clarification request naming the exact missing
 * sections, never invented. Also attaches an extracted spec to a
 * title/description/industry submission when the description carries the
 * content, because the independent verifier requires the spec inside the
 * source artifact. Title/description are normalized to the spec's exact
 * values, which the verifier binds byte-for-byte.
 */
export function normalizeEnterpriseIntakeBody(body: unknown): unknown {
  if (!body || typeof body !== "object" || Array.isArray(body)) return body;
  const value = { ...(body as Record<string, unknown>) };
  const singleText = [value.submission_text, value.problem_text, value.text]
    .find(item => typeof item === "string" && item.trim().length > 0) as string | undefined;
  if (singleText && !value.engineering_spec) {
    const extracted = extractEngineeringSpecFromText(singleText, {
      title: typeof value.title === "string" ? value.title : undefined,
      industry: typeof value.industry === "string" ? value.industry : undefined,
    });
    if (!extracted.ok) {
      throw new TypeError(
        `Clarification required; essential content missing for: ${extracted.missing.join(", ")}. ${extracted.reason}`);
    }
    value.engineering_spec = extracted.spec;
  } else if (!value.engineering_spec &&
      typeof value.description === "string" && typeof value.title === "string" &&
      typeof value.industry === "string") {
    const extracted = extractEngineeringSpecFromText(value.description, {
      title: value.title, industry: value.industry,
    });
    if (extracted.ok) value.engineering_spec = extracted.spec;
  }
  const spec = value.engineering_spec;
  if (spec && typeof spec === "object" && !Array.isArray(spec)) {
    const record = spec as Record<string, unknown>;
    if (typeof record.businessProblemTitle === "string") value.title = record.businessProblemTitle;
    if (typeof record.completeProblemDescription === "string") value.description = record.completeProblemDescription;
    if (typeof record.industry === "string" &&
        (typeof value.industry !== "string" || !record.industry.startsWith(value.industry))) {
      value.industry = record.industry.slice(0, 120);
    }
  }
  delete value.submission_text; delete value.problem_text; delete value.text;
  return value;
}

export type EnterpriseProblemIntakeDependencies = {
  resolvePrincipal: typeof resolveEnterprisePrincipal;
  parseMultipart: typeof parseProblemMultipart;
  validateProblem: typeof validateEnterpriseProblem;
  validateDocumentBatch: typeof validateProblemDocumentBatch;
  prepareDocument: typeof prepareProblemDocument;
  createWithDocuments: typeof createEnterpriseProblemWithSupportingDocuments;
  createProblem: typeof createEnterpriseProblem;
};

/** The same production handler can be mounted with isolated persistence adapters in HTTP integration tests. */
export function createEnterpriseProblemIntakeHandler(
  overrides: Partial<EnterpriseProblemIntakeDependencies> = {},
) {
  const dependencies: EnterpriseProblemIntakeDependencies = {
    resolvePrincipal: resolveEnterprisePrincipal,
    parseMultipart: parseProblemMultipart,
    validateProblem: validateEnterpriseProblem,
    validateDocumentBatch: validateProblemDocumentBatch,
    prepareDocument: prepareProblemDocument,
    createWithDocuments: createEnterpriseProblemWithSupportingDocuments,
    createProblem: createEnterpriseProblem,
    ...overrides,
  };
  return async (req: Request, res: Response) => {
    const principal = dependencies.resolvePrincipal(req);
    res.setHeader("Cache-Control", "no-store");
    if (!principal) {
      res.status(401).json({ state: "AUTHORIZATION_REQUIRED" });
      return;
    }
    try {
      const multipart = /^multipart\/form-data(?:\s*;|$)/i.test(req.get("content-type") ?? "");
      if (multipart) {
        const parsed = await dependencies.parseMultipart(req);
        let constraints: unknown;
        try { constraints = JSON.parse(parsed.fields.constraints ?? "[]"); }
        catch { throw new TypeError("Constraints must be a JSON array."); }
        if (!Array.isArray(constraints) || constraints.some(item => typeof item !== "string")) {
          throw new TypeError("Constraints must be a JSON array of strings.");
        }
        const input = dependencies.validateProblem(normalizeEnterpriseIntakeBody({ ...parsed.fields, constraints }));
        dependencies.validateDocumentBatch(parsed.files);
        const docs = await Promise.all(parsed.files.map(file => dependencies.prepareDocument(file)));
        const saved = await dependencies.createWithDocuments(
          { tenantId: principal.tenantId, userId: principal.userId }, input, docs,
        );
        res.status(201).json({
          state: "PERSISTED_CUSTOMER_TRIAL_AVAILABLE",
          problem: saved.problem,
          supporting_documents: saved.receipt,
          next_step: "CUSTOMER_CONTROLLED_TRIAL",
          solution_generation: "NOT_STARTED",
        });
        return;
      }
      const input = dependencies.validateProblem(normalizeEnterpriseIntakeBody(req.body));
      const problem = await dependencies.createProblem(
        { tenantId: principal.tenantId, userId: principal.userId }, input,
      );
      res.status(201).json({
        state: "PERSISTED_CUSTOMER_TRIAL_AVAILABLE",
        problem,
        next_step: "CUSTOMER_CONTROLLED_TRIAL",
        solution_generation: "NOT_STARTED",
      });
    } catch (error) {
      if (error instanceof TypeError) {
        res.status(400).json({ state: "INVALID_SUBMISSION", message: error.message });
        return;
      }
      if (error instanceof EnterprisePersistenceUnavailable) {
        res.status(503).json({ state: "PERSISTENCE_BLOCKED", message: error.message });
        return;
      }
      res.status(503).json({ state: "SUBMISSION_NOT_CONFIRMED" });
    }
  };
}


export const enterpriseRouter = Router();
enterpriseRouter.use(marketplaceLifecycleRouter);
enterpriseRouter.use(nonprofitAdminRouter);
enterpriseRouter.use(irsFirstAdminRouter);
export const INDEPENDENT_VERIFIER_EVIDENCE_PATH = "/verify-evidence";

/** Requesting an assessment is not reviewer authority or release authorization. */
export function mayRequestIndependentAssessment(
  role: string,
  principalUserId: string,
  jobCreatedBy: string | null | undefined,
): boolean {
  return isEnterpriseSolutionReviewer(role) || (
    Boolean(principalUserId) && jobCreatedBy === principalUserId
  );
}

export function enterpriseProblemIntakeCapability(
  probe: Awaited<ReturnType<typeof probeEnterpriseDatabase>>,
): string {
  return probe.ready
    ? "TENANT_SCOPED_PERSISTENCE_READY"
    : `BLOCKED_${probe.reason.toUpperCase()}`;
}

export async function requestIndependentIntegrityAssessment(principal: EnterprisePrincipal, jobId: string) {
  const baseUrl = process.env.SOLVEX_INDEPENDENT_VERIFIER_URL?.trim();
  const token = process.env.SOLVEX_INDEPENDENT_VERIFIER_TOKEN ?? "";
  if (!baseUrl || token.length < 32) {
    throw new EnterpriseSolutionJobUnavailable("Independent verifier service is not configured; assessment is fail-closed.");
  }
  const input = await getEnterpriseSourceArtifactForVerifier(
    { tenantId: principal.tenantId }, jobId,
  );
  let endpoint: URL;
  try { endpoint = new URL(INDEPENDENT_VERIFIER_EVIDENCE_PATH, baseUrl); }
  catch { throw new EnterpriseSolutionJobUnavailable("Independent verifier URL is invalid."); }
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      bundle: input.bundle,
      evidence_bundle_sha256: input.evidenceBundleSha256,
      source_artifact_base64: Buffer.from(input.sourceArtifact).toString("base64"),
      jit_candidate_base64: Buffer.from(input.jitCandidate).toString("base64"),
      jit_candidate_sha256: input.jitCandidateSha256,
      jit_candidate_size_bytes: input.jitCandidateSizeBytes,
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    throw new EnterpriseSolutionJobUnavailable(`Independent verifier returned HTTP ${response.status}; assessment is not confirmed.`);
  }
  const envelope = await response.json() as Record<string, unknown>;
  const assessment = envelope.assessment && typeof envelope.assessment === "object" && !Array.isArray(envelope.assessment)
    ? envelope.assessment as Record<string, unknown> : envelope;
  const signedAttestationToken = typeof envelope.signed_attestation_token === "string"
    ? envelope.signed_attestation_token : null;
  if (assessment.state !== "ASSESSMENT_COMPLETE" ||
      assessment.integrity !== "VERIFIED" ||
      assessment.factual_verdict !== "UNVERIFIED" ||
      assessment.release_authorization !== "BLOCKED" ||
      assessment.attestation !== "NOT_ISSUED" ||
      assessment.job_id !== jobId ||
      assessment.source_sha256 !== input.sourceSha256 ||
      assessment.jit_candidate_sha256 !== input.jitCandidateSha256 ||
      assessment.evidence_bundle_sha256 !== input.evidenceBundleSha256) {
    throw new EnterpriseSolutionJobUnavailable("Independent verifier response failed tenant/job/digest/status binding checks.");
  }
  return {
    assessment,
    signedAttestationToken,
    signingStatus: typeof envelope.signing_status === "string" ? envelope.signing_status : "NOT_ISSUED",
  };
}

export async function enterpriseVerifierTrust(): Promise<EnterpriseVerifierTrust> {
  const issuer = process.env.SOLVEX_ENTERPRISE_VERIFIER_ISSUER?.trim() ?? "";
  const audience = process.env.SOLVEX_ENTERPRISE_VERIFIER_AUDIENCE?.trim() ?? "";
  const encodedKeys = process.env.SOLVEX_ENTERPRISE_VERIFIER_PUBLIC_KEYS_JSON ?? "";
  const allowedVerifierProfiles = (process.env.SOLVEX_ENTERPRISE_VERIFIER_ALLOWED_PROFILES ?? "")
    .split(",").map(value => value.trim()).filter(Boolean);
  if (!issuer || !audience || !encodedKeys || allowedVerifierProfiles.length === 0) {
    throw new EnterpriseSolutionJobUnavailable("Independent verifier trust roots and immutable profile allowlist are not configured.");
  }
  let publicKeys: unknown;
  try { publicKeys = JSON.parse(encodedKeys); }
  catch { throw new EnterpriseSolutionJobUnavailable("Independent verifier public-key trust configuration is invalid JSON."); }
  if (!publicKeys || typeof publicKeys !== "object" || Array.isArray(publicKeys) ||
      Object.entries(publicKeys as Record<string, unknown>).length === 0 ||
      Object.values(publicKeys as Record<string, unknown>).some(value => typeof value !== "string" || !value.includes("BEGIN PUBLIC KEY"))) {
    throw new EnterpriseSolutionJobUnavailable("Independent verifier public-key trust configuration is invalid.");
  }
  return {
    issuer,
    audience,
    publicKeys: publicKeys as Record<string, string>,
    allowedVerifierProfiles,
    replayStore: await createNeonEnterpriseVerifierReplayStore(),
  };
}



/** Five business-owned node entitlements. Only verified OWNER/ADMIN principals may allocate them. */

enterpriseRouter.get("/node-enroll", (req, res) => {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  const nonce = randomBytes(18).toString("base64");
  res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'nonce-" + nonce + "'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  const candidate = typeof req.query.token === "string" && req.query.token.length <= 256 ? req.query.token : "";
  // Enrollment tokens have a fixed tenant-UUID + 32-byte base64url format.
  // Reject anything else and escape "<" before embedding JSON in an inline script.
  const token = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.[A-Za-z0-9_-]{43}$/i.test(candidate) ? candidate : "";
  const serializedToken = JSON.stringify(token).replace(/</g, "\\u003c");
  const html = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>SOLVEX Node Enrollment</title></head><body><h1>SOLVEX business node enrollment</h1><p>Activate this business-assigned node on this device.</p><label>Device label <input id="label" maxlength="120" value="Business device"></label><button id="activate">Generate device identity and activate</button><pre id="status">Waiting for activation.</pre><script nonce="' + nonce + '">const token=' + serializedToken + ';const status=document.querySelector("#status");document.querySelector("#activate").addEventListener("click",async()=>{const button=document.querySelector("#activate");button.disabled=true;try{if(!token)throw new Error("Enrollment token missing");const pair=await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},false,["sign","verify"]);const spki=await crypto.subtle.exportKey("spki",pair.publicKey);const bytes=new Uint8Array(spki);let binary="";for(const b of bytes)binary+=String.fromCharCode(b);const pem="-----BEGIN PUBLIC KEY-----\\n"+btoa(binary).match(/.{1,64}/g).join("\\n")+"\\n-----END PUBLIC KEY-----";const db=await new Promise((resolve,reject)=>{const request=indexedDB.open("solvex-node-identity",1);request.onupgradeneeded=()=>request.result.createObjectStore("keys");request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});await new Promise((resolve,reject)=>{const tx=db.transaction("keys","readwrite");tx.objectStore("keys").put(pair.privateKey,"node-private-key");tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});const response=await fetch("/api/enterprise/node-enrollment/activate",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({token:token,device_id:crypto.randomUUID(),device_label:document.querySelector("#label").value,public_key_pem:pem})});const body=await response.json();if(!response.ok)throw new Error(body.reason||body.state||"Activation rejected");status.textContent="NODE ACTIVATED\\nNode: "+body.node_number+"\\nKey fingerprint: "+body.key_fingerprint_sha256+"\\nNon-exportable private key stored on this device."; await new Promise((resolve,reject)=>{const tx=db.transaction("keys","readwrite");tx.objectStore("keys").put(body.node_id,"node-id");tx.objectStore("keys").put(body.tenant_id,"tenant-id");tx.objectStore("keys").put(body.node_number,"node-number");tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);}); }catch(error){status.textContent="ACTIVATION FAILED: "+error.message;button.disabled=false;}});</script></body></html>';
  res.status(200).type("html").send(html);
});

enterpriseRouter.get("/nodes", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!principal) { res.status(401).json({ state: "AUTHORIZATION_REQUIRED" }); return; }
  try {
    const nodes = await listBusinessNodes(principal);
    const grouped = new Map<string, { company_name: string; solution_id: string; node_count: number; node_numbers: number[] }>();
    for (const node of nodes) {
      if (!node.company_name || !node.solution_id) continue;
      const key = `${node.company_name}\\u0000${node.solution_id}`;
      const group = grouped.get(key) ?? { company_name: node.company_name, solution_id: node.solution_id, node_count: 0, node_numbers: [] };
      group.node_count += 1;
      group.node_numbers.push(node.node_number);
      grouped.set(key, group);
    }
    res.status(200).json({
      state: "TENANT_SCOPED_NODE_INVENTORY",
      node_count: nodes.length,
      licensed_meshes: Array.from(grouped.values()),
      nodes,
    });
  } catch (error) {
    res.status(error instanceof BusinessNodeMeshUnavailable ? 503 : 403).json({ state: "NODE_INVENTORY_UNAVAILABLE", reason: error instanceof Error ? error.message : "unknown" });
  }
});
enterpriseRouter.post("/nodes/:nodeNumber/agate/provision", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!principal) { res.status(401).json({ state: "AUTHORIZATION_REQUIRED" }); return; }
  try {
    const nodeNumber = Number(req.params.nodeNumber);
    if (!Number.isSafeInteger(nodeNumber) || nodeNumber < 1 || nodeNumber > 999999) {
      res.status(400).json({ state: "INVALID_NODE_NUMBER" }); return;
    }
    const nodes = await listBusinessNodes(principal);
    const node = nodes.find(item => item.node_number === nodeNumber);
    if (!node || !node.company_name || !node.solution_id || node.state === "REVOKED") {
      res.status(409).json({ state: "AGATE_PROVISIONING_BLOCKED", reason: "COMPANY_SOLUTION_NODE_ENTITLEMENT_NOT_FOUND" }); return;
    }
    const service = await createAgateNodeIdentityService(principal.tenantId);
    const nodeId = `NODE-${String(nodeNumber).padStart(2, "0")}`;
    const provisioned = await service.provisionNode({
      companyName: node.company_name,
      nodeId,
      solutionId: node.solution_id,
    });
    res.status(201).json({
      state: "AGATE_NODE_PROVISIONED",
      node_number: nodeNumber,
      node_id: provisioned.node_id,
      company_name: provisioned.company_name,
      solution_id: provisioned.solution_id,
      key_id: provisioned.key_id,
      one_time_node_secret: provisioned.one_time_node_secret,
      header_prefix: "AGATE",
      header_length: 380,
      header_scope: "ONE_NODE_PER_FRESH_REQUEST",
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : "unknown";
    const blocked = reason.startsWith("AGATE_BLOCKED:");
    res.status(blocked ? 409 : 503).json({ state: "AGATE_PROVISIONING_BLOCKED", reason });
  }
});

enterpriseRouter.post("/nodes/initialize", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!principal) { res.status(401).json({ state: "AUTHORIZATION_REQUIRED", nodes_issued: 0, payments_enabled: false }); return; }
  try {
    res.status(200).json(await issueNodePack(principal));
  } catch (error) {
    const reason = error instanceof Error ? error.message : "unknown";
    const blocked = reason.startsWith("SOFTWARE_") || reason.startsWith("ENTITLEMENT_") || reason.startsWith("PURCHASE_ENTITLEMENT_") || reason.startsWith("NODE_PACK_") || reason.startsWith("NODE_ENTITLEMENT_") || reason === "BUSINESS_ADMIN_AUTHORITY_REQUIRED";
    res.status(blocked ? 409 : error instanceof BusinessNodeMeshUnavailable ? 503 : 403).json({
      state: "NODE_PACK_ISSUANCE_BLOCKED",
      reason,
      payments_enabled: false,
      nodes_issued: 0,
    });
  }
});

/** Service-to-service verifier intake. It records only externally attested purchases; it does not process payments. */
enterpriseRouter.post("/purchase-entitlements/verified", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const authorization = req.get("authorization") ?? "";
  const verifierToken = authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
  try {
    const result = await recordVerifiedSoftwarePurchase({
      verifierToken,
      tenantId: req.body?.tenant_id,
      purchaseId: req.body?.purchase_id,
      companyName: req.body?.company_name,
      solutionId: req.body?.solution_id,
      nodesAllowed: req.body?.nodes_allowed,
      verificationSource: req.body?.verification_source,
      evidenceSha256: req.body?.evidence_sha256,
      verifiedBy: req.body?.verified_by,
    });
    res.status(201).json(result);
  } catch (error) {
    if (error instanceof TypeError) {
      res.status(400).json({ state: "INVALID_PURCHASE_VERIFICATION", reason: error.message });
      return;
    }
    const reason = error instanceof Error ? error.message : "unknown";
    res.status(reason.includes("ALREADY_EXISTS") ? 409 : 503).json({
      state: "PURCHASE_VERIFICATION_NOT_RECORDED",
      reason,
      payments_enabled: false,
    });
  }
});

enterpriseRouter.post("/node-heartbeat", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    res.status(200).json(await acceptNodeHeartbeat({ tenantId: String(req.body?.tenant_id ?? ""), nodeId: String(req.body?.node_id ?? ""), issuedAt: String(req.body?.issued_at ?? ""), signature: String(req.body?.signature ?? "") }));
  } catch (error) {
    if (error instanceof TypeError) { res.status(400).json({ state: "INVALID_HEARTBEAT" }); return; }
    res.status(401).json({ state: "HEARTBEAT_REJECTED", reason: error instanceof Error ? error.message : "unknown", mesh_executed: false });
  }
});

enterpriseRouter.post("/node-message", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    res.status(200).json(await acceptNodeMessage({ tenantId: String(req.body?.tenant_id ?? ""), fromNodeId: String(req.body?.from_node_id ?? ""), messageId: String(req.body?.message_id ?? ""), issuedAt: String(req.body?.issued_at ?? ""), toNodeNumber: Number(req.body?.to_node), body: String(req.body?.body ?? ""), signature: String(req.body?.signature ?? "") }));
  } catch (error) {
    if (error instanceof TypeError) { res.status(400).json({ state: "INVALID_NODE_MESSAGE" }); return; }
    res.status(401).json({ state: "NODE_MESSAGE_REJECTED", reason: error instanceof Error ? error.message : "unknown", mesh_executed: false });
  }
});

enterpriseRouter.post("/node-inbox", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const result = await readNodeInbox({
      tenantId: String(req.body?.tenant_id ?? ""),
      nodeId: String(req.body?.node_id ?? ""),
      issuedAt: String(req.body?.issued_at ?? ""),
      signature: String(req.body?.signature ?? ""),
    });
    res.status(200).json(result);
  } catch (error) {
    if (error instanceof TypeError) { res.status(400).json({ state: "INVALID_NODE_INBOX_REQUEST" }); return; }
    res.status(401).json({ state: "NODE_INBOX_REJECTED", reason: error instanceof Error ? error.message : "unknown", mesh_executed: false });
  }
});

enterpriseRouter.get("/nodes/mesh", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!principal) { res.status(401).json({ state: "AUTHORIZATION_REQUIRED" }); return; }
  try {
    const companyName = typeof req.query.company_name === "string" ? req.query.company_name : "";
    const solutionId = typeof req.query.solution_id === "string" ? req.query.solution_id : "";
    if (!companyName || !solutionId) {
      res.status(400).json({ state: "COMPANY_SOLUTION_REQUIRED", mesh_executed: false });
      return;
    }
    const mesh = await readMeshControl(principal, companyName, solutionId);
    res.status(200).json({ state: "NODE_MESH_STATUS", ...mesh.control, company_name: mesh.company_name, solution_id: mesh.solution_id, migration: mesh.migration, nodes: mesh.nodes });
  } catch (error) {
    res.status(error instanceof TypeError ? 400 : error instanceof BusinessNodeMeshUnavailable ? 503 : 403).json({ state: "NODE_MESH_UNAVAILABLE", reason: error instanceof Error ? error.message : "unknown", mesh_executed: false });
  }
});

enterpriseRouter.get("/node-console", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.type("html").send(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>SOLVEX business node console</title></head><body><h1>SOLVEX business node console</h1><p>Each enrolled device signs its heartbeat, outgoing messages, and inbox requests with its non-exportable P-256 key.</p><button id="beat">Send signed heartbeat</button><hr><label>Destination node <select id="destination"><option value="">Loading entitled peers…</option></select></label><p><textarea id="message" maxlength="4000" placeholder="Message to another business node"></textarea></p><button id="send">Send signed node message</button><button id="poll">Receive inbox</button><pre id="out">Waiting for node action.</pre><script>
async function identity() {
  const db = await new Promise((resolve, reject) => { const request = indexedDB.open("solvex-node-identity", 1); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
  const tx = db.transaction("keys"); const store = tx.objectStore("keys");
  const read = key => new Promise((resolve, reject) => { const request = store.get(key); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
  const values = await Promise.all([read("node-private-key"), read("node-id"), read("tenant-id"), read("node-number")]);
  const stored = { key: values[0], id: values[1], tenant: values[2], number: Number(values[3]) };
  if (!stored.key || !stored.id || !stored.tenant || !Number.isInteger(stored.number)) throw new Error("This device is not enrolled.");
  return stored;
}
async function loadPeers() {
  const stored = await identity();
  const response = await fetch("/api/enterprise/nodes", { headers: { "accept": "application/json" } });
  const inventory = await response.json();
  if (!response.ok || !Array.isArray(inventory.nodes)) throw new Error(inventory.reason || inventory.state || "Unable to load licensed node inventory.");
  const own = inventory.nodes.find(node => Number(node.node_number) === stored.number);
  if (!own || !own.company_name || !own.solution_id) throw new Error("This node is not bound to a company and solution license.");
  const peers = inventory.nodes.filter(node =>
    node.company_name === own.company_name &&
    node.solution_id === own.solution_id &&
    node.state === "ACTIVE" &&
    Number(node.node_number) !== stored.number
  );
  const select = document.querySelector("#destination");
  select.replaceChildren();
  for (const peer of peers) {
    const option = document.createElement("option");
    option.value = String(peer.node_number);
    option.textContent = "Node " + peer.node_number;
    select.append(option);
  }
  if (peers.length === 0) {
    const option = document.createElement("option");
    option.value = "";
    option.textContent = "No active peers in this license";
    select.append(option);
  }
}
loadPeers().catch(error => {
  const option = document.createElement("option");
  option.value = "";
  option.textContent = "Peer inventory unavailable";
  document.querySelector("#destination").replaceChildren(option);
  document.querySelector("#out").textContent = error.message;
});
async function sign(stored, payload) {
  const raw = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, stored.key, new TextEncoder().encode(payload));
  const bytes = new Uint8Array(raw); let binary = ""; for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/g, "");
}
async function post(path, body) {
  const response = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.reason || result.state || "Node request rejected");
  return result;
}
document.querySelector("#beat").addEventListener("click", async () => {
  const out = document.querySelector("#out");
  try {
    const stored = await identity(); const issuedAt = new Date().toISOString();
    const signature = await sign(stored, "SOLVEX_NODE_HEARTBEAT_V1\\n" + stored.tenant + "\\n" + stored.id + "\\n" + issuedAt);
    const result = await post("/api/enterprise/node-heartbeat", { tenant_id: stored.tenant, node_id: stored.id, issued_at: issuedAt, signature });
    out.textContent = result.state + "\\nmesh_executed=" + result.mesh_executed;
  } catch (error) { out.textContent = error.message; }
});
document.querySelector("#send").addEventListener("click", async () => {
  const out = document.querySelector("#out");
  try {
    const stored = await identity(); const body = document.querySelector("#message").value;
    const to = Number(document.querySelector("#destination").value);
    if (!Number.isSafeInteger(to) || to < 1 || to === stored.number) throw new Error("Choose an active peer from this company's licensed solution mesh.");
    if (!body.trim()) throw new Error("Enter a message before sending.");
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body));
    const bodySha = Array.from(new Uint8Array(hash)).map(b => b.toString(16).padStart(2, "0")).join("");
    const messageId = crypto.randomUUID(); const issuedAt = new Date().toISOString();
    const payload = "SOLVEX_NODE_MESSAGE_V1\\n" + stored.tenant + "\\n" + messageId + "\\n" + issuedAt + "\\n" + stored.number + "\\n" + to + "\\n" + bodySha;
    const signature = await sign(stored, payload);
    const result = await post("/api/enterprise/node-message", { tenant_id: stored.tenant, from_node_id: stored.id, message_id: messageId, issued_at: issuedAt, to_node: to, body, signature });
    out.textContent = result.state + "\\nfrom=" + result.from_node + " to=" + result.to_node + "\\nsha256=" + result.body_sha256;
  } catch (error) { out.textContent = error.message; }
});
document.querySelector("#poll").addEventListener("click", async () => {
  const out = document.querySelector("#out");
  try {
    const stored = await identity(); const issuedAt = new Date().toISOString();
    const payload = "SOLVEX_NODE_INBOX_V1\\n" + stored.tenant + "\\n" + stored.id + "\\n" + issuedAt;
    const signature = await sign(stored, payload);
    const result = await post("/api/enterprise/node-inbox", { tenant_id: stored.tenant, node_id: stored.id, issued_at: issuedAt, signature });
    out.textContent = result.state + " (" + result.delivered_messages + " messages)\\n" + result.messages.map(m => "From node " + m.from_node + ": " + m.body).join("\\n");
  } catch (error) { out.textContent = error.message; }
});
</script></body></html>`);
});
enterpriseRouter.post("/nodes/:nodeNumber/invite", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!principal) { res.status(401).json({ state: "AUTHORIZATION_REQUIRED" }); return; }
  const nodeNumber = Number(req.params.nodeNumber);
  try {
    const invitation = await inviteBusinessNode(principal, nodeNumber, req.body?.email);
    const mail = DaisyAuthEmailDelivery.fromEnvironment();
    try {
      await mail.sendNodeEnrollmentInvite(invitation.email, nodeNumber, invitation.enrollment_url);
    } catch {
      res.status(503).json({ state: "INVITATION_EMAIL_NOT_SENT", node_number: nodeNumber, entitlement_state: "INVITED", retry_required: true, token_disclosed: false });
      return;
    }
    res.status(202).json({ state: "NODE_INVITATION_SENT", node_number: nodeNumber, recipient: invitation.email, expires_in_seconds: invitation.expires_in_seconds, enrollment_token_disclosed: false });
  } catch (error) {
    if (error instanceof TypeError) { res.status(400).json({ state: "INVALID_NODE_INVITATION", reason: error.message }); return; }
    res.status(error instanceof BusinessNodeMeshUnavailable ? 503 : 403).json({ state: "NODE_INVITATION_BLOCKED", reason: error instanceof Error ? error.message : "unknown" });
  }
});
enterpriseRouter.post("/nodes/:nodeNumber/revoke", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!principal) { res.status(401).json({ state: "AUTHORIZATION_REQUIRED" }); return; }
  try {
    const nodeNumber = Number(req.params.nodeNumber);
    if (!Number.isSafeInteger(nodeNumber) || nodeNumber < 1 || nodeNumber > 999999) {
      res.status(400).json({ state: "INVALID_NODE_NUMBER" });
      return;
    }
    let agateIdentityRevoked: boolean | null = null;
    // If AGATE is configured, revoke the node key before changing the business
    // node state. If AGATE revocation fails, fail closed and do not report a
    // completed business-node revocation.
    if (process.env.SOLVEX_AGATE_DATABASE_URL) {
      const service = await createAgateNodeIdentityService(principal.tenantId);
      agateIdentityRevoked = await service.revokeNode(`NODE-${String(nodeNumber).padStart(2, "0")}`);
    }
    const result = await revokeBusinessNode(principal, nodeNumber);
    res.status(200).json({ state: "NODE_REVOKED", ...result, agate_identity_revoked: agateIdentityRevoked });
  } catch (error) {
    if (error instanceof TypeError) { res.status(400).json({ state: "INVALID_NODE_NUMBER" }); return; }
    res.status(error instanceof BusinessNodeMeshUnavailable ? 503 : 403).json({ state: "NODE_REVOCATION_BLOCKED", reason: error instanceof Error ? error.message : "unknown" });
  }
});
/** Public one-time-token exchange; the invite token is consumed atomically and is not a tenant selector. */
enterpriseRouter.post("/node-enrollment/activate", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const result = await activateBusinessNode({ token: req.body?.token, deviceId: req.body?.device_id, deviceLabel: req.body?.device_label, publicKey: req.body?.public_key_pem });
    res.status(200).json(result);
  } catch (error) {
    if (error instanceof TypeError) { res.status(400).json({ state: "INVALID_ENROLLMENT", reason: error.message }); return; }
    res.status(409).json({ state: "NODE_ENROLLMENT_REJECTED", reason: error instanceof Error ? error.message : "unknown" });
  }
});

enterpriseRouter.get("/readyz", async (_req, res) => {
  const [probe, worker] = await Promise.all([
    probeEnterpriseDatabase(),
    probeEnterpriseWorkerReadiness(),
  ]);
  res.setHeader("Cache-Control", "no-store");
  // Database readiness and isolated-worker readiness are separate facts.
  // A syntactically valid worker URL is never reported as a healthy worker.
  const ready = probe.ready && worker.status === "CONFIGURED";
  res.status(ready ? 200 : 503).json({
    status: ready ? "ready" : "not_ready",
    reason: !probe.ready ? probe.reason : worker.status !== "CONFIGURED" ? worker.state : undefined,
    intake: { status: probe.ready ? "ready" : "not_ready", reason: probe.reason },
    database: { connected: probe.ready },
    worker,
    publication: "NOT_AUTHORIZED",
    payments_enabled: false,
  });
});

/**
 * This endpoint proves only that the request crossed the shared OIDC and
 * active-membership boundary. A queued solution job is not a worker execution,
 * verified solution, marketplace authorization, or deployment permission.
 */
enterpriseRouter.get("/session", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Pragma", "no-cache");
  if (!principal) {
    res.status(401).json({
      state: "AUTHORIZATION_REQUIRED",
      message: "A verified OIDC session and active tenant membership are required.",
    });
    return;
  }
  const intakeProbe = await probeEnterpriseDatabase();
  res.status(200).json({
    state: "AUTHENTICATED_TENANT_BOUNDARY_ACTIVE",
    user_id: principal.userId,
    tenant_id: principal.tenantId,
    role: principal.role,
    capabilities: {
      problem_intake: enterpriseProblemIntakeCapability(intakeProbe),
      problem_intake_ready: intakeProbe.ready,
      solution_job_queue: "IMPLEMENTED_HUMAN_REVIEW_REQUIRED",
      worker_dispatch: enterpriseWorkerRemoteConfigured() ? "CONFIGURED_FAIL_CLOSED" : "NOT_CONFIGURED",
      solution_generation: "TENANT_SCOPED_TETHER_BUBBLE_DRAFT_AFTER_HUMAN_REVIEW",
      marketplace_orders: "NOT_CONNECTED",
      publication: "NOT_AUTHORIZED",
    },
  });
});

enterpriseRouter.post("/solution-jobs/:jobId/guest-test-grants", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Pragma", "no-cache");
  if (!principal) {
    res.status(401).json({ state: "AUTHORIZATION_REQUIRED" });
    return;
  }
  if (!RESOURCE_ID.test(req.params.jobId)) {
    res.status(400).json({ state: "INVALID_SOLUTION_JOB_ID" });
    return;
  }
  try {
    const grant = await createEnterpriseCustomerGuestTestGrant(
      { tenantId: principal.tenantId, userId: principal.userId },
      req.params.jobId,
    );
    res.status(201).json(grant);
  } catch (error) {
    if (error instanceof EnterpriseSolutionJobConflict) {
      res.status(409).json({ state: "CUSTOMER_GUEST_TEST_GRANT_BLOCKED", reason: error.message });
      return;
    }
    if (error instanceof EnterpriseSolutionJobUnavailable) {
      res.status(503).json({ state: "CUSTOMER_GUEST_TEST_GRANT_UNAVAILABLE", reason: error.message });
      return;
    }
    res.status(503).json({ state: "CUSTOMER_GUEST_TEST_GRANT_UNAVAILABLE" });
  }
});

enterpriseRouter.post("/solution-jobs/:jobId/guest-test-grants/:grantId/revoke", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Pragma", "no-cache");
  if (!principal) {
    res.status(401).json({ state: "AUTHORIZATION_REQUIRED" });
    return;
  }
  if (!RESOURCE_ID.test(req.params.jobId) || !RESOURCE_ID.test(req.params.grantId)) {
    res.status(400).json({ state: "INVALID_GUEST_TEST_GRANT_ID" });
    return;
  }
  try {
    const result = await revokeEnterpriseCustomerGuestTestGrant(
      { tenantId: principal.tenantId, userId: principal.userId },
      req.params.jobId,
      req.params.grantId,
    );
    res.status(200).json({
      state: "CUSTOMER_GUEST_TEST_GRANT_REVOKED",
      grant_id: result.grantId,
      revoked_at: result.revokedAt,
      execution_authorized: false,
      release_authorized: false,
    });
  } catch (error) {
    if (error instanceof EnterpriseSolutionJobConflict) {
      res.status(409).json({ state: "CUSTOMER_GUEST_TEST_GRANT_NOT_ACTIVE", reason: error.message });
      return;
    }
    res.status(503).json({ state: "CUSTOMER_GUEST_TEST_GRANT_REVOCATION_UNAVAILABLE" });
  }
});

enterpriseRouter.post("/problems/:problemId/customer-trial", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!principal) {
    res.status(401).json({ state: "AUTHORIZATION_REQUIRED" });
    return;
  }
  if (!RESOURCE_ID.test(req.params.problemId)) {
    res.status(400).json({ state: "INVALID_PROBLEM_ID" });
    return;
  }
  let failureStage = "WORKER_READINESS";
  try {
    const workerReadiness = await probeEnterpriseWorkerReadiness();
    if (workerReadiness.status !== "CONFIGURED") {
      res.status(503).json({
        state: "CUSTOMER_TRIAL_WORKER_NOT_READY",
        trial_authorized: false,
        worker_state: workerReadiness.state,
        worker_missing: workerReadiness.missing,
        production_release_authorized: false,
        delivery_authorized: false,
      });
      return;
    }
    failureStage = "CUSTOMER_TRIAL_AUTHORIZATION";
    await authorizeEnterpriseCustomerTrial(
      { tenantId: principal.tenantId, userId: principal.userId },
      req.params.problemId,
    );
    failureStage = "SOLUTION_JOB_CREATION";
    const job = await createEnterpriseSolutionJob(
      { tenantId: principal.tenantId, userId: principal.userId },
      req.params.problemId,
    );
    // A retry may find the already-created job. Never dispatch a job that has
    // moved beyond QUEUED; report its persisted state instead of double-starting it.
    if (job.status !== "QUEUED") {
      res.status(200).json({
        state: "CUSTOMER_TRIAL_ALREADY_ACTIVE",
        job_id: job.id,
        job_status: job.status,
        trial_scope: "BOUNDED_PRE_PURCHASE_CANDIDATE_TEST",
        production_release_authorized: false,
        publication_authorized: false,
        delivery_authorized: false,
        payments_enabled: false,
      });
      return;
    }
    failureStage = "WORK_ITEM_LOAD";
    const workItem = await loadEnterpriseWorkItem(
      { tenantId: principal.tenantId },
      String(job.id),
      "runtime",
    );
    if (!workItem) {
      res.status(503).json({
        state: "CUSTOMER_TRIAL_QUEUED_WORK_ITEM_UNAVAILABLE",
        job_id: job.id,
        production_release_authorized: false,
        delivery_authorized: false,
      });
      return;
    }
    failureStage = "DISPATCH_TOKEN_CREATION";
    const dispatch = createEnterpriseWorkerDispatchToken({
      tenantId: principal.tenantId,
      jobId: String(job.id),
      workItem: workItem as Parameters<typeof createEnterpriseWorkerDispatchToken>[0]["workItem"],
    });
    failureStage = "DISPATCH_RESERVATION";
    await reserveEnterpriseSolutionJobDispatch({
      tenantId: principal.tenantId,
      jobId: String(job.id),
      workerId: dispatch.claims.worker_id,
      workerProfile: dispatch.claims.worker_profile,
      sourceSha256: dispatch.claims.source_sha256,
    });
    failureStage = "REMOTE_WORKER_DISPATCH";
    // Return the job identity immediately. The browser can now poll this exact
    // tenant-scoped job while Kinetic waits for the worker's sequential receipts.
    res.status(202).json({
      state: "CUSTOMER_TRIAL_DISPATCHED",
      job_id: job.id,
      job_status: "RUNNING",
      worker_dispatch: "ACCEPTED_FOR_EXECUTION",
      pipeline_stages_initialized: job.initialized_stages,
      trial_scope: "BOUNDED_PRE_PURCHASE_CANDIDATE_TEST",
      production_release_authorized: false,
      publication_authorized: false,
      delivery_authorized: false,
      payments_enabled: false,
    });
    void dispatchEnterpriseSolutionJobRemote(dispatch.token, String(job.id)).catch(async error => {
      const workerFailure = error instanceof EnterpriseRemoteWorkerDispatchError
        ? { worker_status: error.status, worker_state: error.state, worker_failure_stage: error.failureStage }
        : { worker_state: "WORKER_DISPATCH_UNCONFIRMED" };
      req.log.error({ ...workerFailure, jobId: job.id }, "Background customer trial worker dispatch failed");
      try {
        await blockEnterpriseSolutionJobDispatch({
          tenantId: principal.tenantId,
          jobId: String(job.id),
          workerId: dispatch.claims.worker_id,
          sourceSha256: dispatch.claims.source_sha256,
        });
      } catch (blockError) {
        req.log.error({ err: blockError, jobId: job.id }, "Could not persist background worker dispatch block");
      }
    });
    return;
  } catch (error) {
    if (error instanceof EnterpriseSolutionJobConflict) {
      res.status(409).json({ state: "CUSTOMER_TRIAL_NOT_STARTED", message: error.message });
      return;
    }
    if (error instanceof EnterpriseSolutionJobUnavailable) {
      res.status(503).json({ state: "CUSTOMER_TRIAL_BLOCKED", failure_stage: failureStage, message: error.message });
      return;
    }
    if (error instanceof EnterpriseRemoteWorkerDispatchError) {
      res.status(503).json({
        state: "CUSTOMER_TRIAL_WORKER_REJECTED",
        failure_stage: failureStage,
        worker_status: error.status,
        worker_state: error.state,
        worker_failure_stage: error.failureStage,
      });
      return;
    }
    req.log.error({ err: error, failureStage, problemId: req.params.problemId }, "Customer bounded trial could not be confirmed");
    res.status(503).json({ state: "CUSTOMER_TRIAL_NOT_CONFIRMED", failure_stage: failureStage });
  }
});

enterpriseRouter.post("/problems", createEnterpriseProblemIntakeHandler());

enterpriseRouter.get("/problems/:problemId/supporting-documents", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!principal) { res.status(401).json({ state: "AUTHORIZATION_REQUIRED" }); return; }
  if (!RESOURCE_ID.test(req.params.problemId)) { res.status(404).json({ state: "NOT_FOUND" }); return; }
  try {
    const documents = await listEnterpriseProblemSupportingDocumentReceipts({ tenantId: principal.tenantId, problemId: req.params.problemId });
    if (documents === null) { res.status(404).json({ state: "NOT_FOUND" }); return; }
    res.status(200).json({ state: "TENANT_SCOPED_SUPPORTING_DOCUMENTS", problem_id: req.params.problemId, supporting_documents: documents });
  } catch { res.status(503).json({ state: "READ_NOT_CONFIRMED" }); }
});

enterpriseRouter.get("/problems", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!principal) {
    res.status(401).json({ state: "AUTHORIZATION_REQUIRED" });
    return;
  }
  try {
    const limit = Number(req.query.limit ?? 50);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      res.status(400).json({ state: "INVALID_LIMIT", allowed: "1..100" });
      return;
    }
    const problems = await listEnterpriseProblems({ tenantId: principal.tenantId, userId: principal.userId }, limit);
    res.status(200).json({ state: "TENANT_SCOPED_READ", count: problems.length, problems });
  } catch (error) {
    if (error instanceof EnterprisePersistenceUnavailable) {
      res.status(503).json({ state: "PERSISTENCE_BLOCKED", message: error.message });
      return;
    }
    res.status(503).json({ state: "READ_NOT_CONFIRMED" });
  }
});

/** Authenticated terminal bridge. The caller must be the trusted terminal service;
 * tenant identity is supplied only from its independently verified OIDC session. */
enterpriseRouter.post("/terminal/problems", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const expected = process.env.SOLVEX_EXECUTION_TOKEN?.trim() ?? "";
  const authorization = req.get("authorization") ?? "";
  const supplied = authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
  const authorized = expected.length >= 32 && supplied.length === expected.length &&
    timingSafeEqual(Buffer.from(supplied), Buffer.from(expected));
  const tenantId = typeof req.body?.tenant_id === "string" ? req.body.tenant_id : "";
  if (!authorized) {
    res.status(401).json({ state: "TERMINAL_SERVICE_AUTHORIZATION_REQUIRED" });
    return;
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(tenantId)) {
    res.status(400).json({ state: "INVALID_TENANT_CONTEXT" });
    return;
  }
  try {
    const problems = await listEnterpriseProblems({ tenantId }, 100);
    res.status(200).json({
      state: "TENANT_SCOPED_TERMINAL_HANDOFF",
      tenant_id: tenantId,
      count: problems.length,
      problems,
      next_step: "CUSTOMER_AGREES_ACCEPTANCE_CRITERIA_IN_TERMINAL",
    });
  } catch (error) {
    res.status(503).json({
      state: "TERMINAL_HANDOFF_UNAVAILABLE",
      reason: error instanceof EnterprisePersistenceUnavailable ? error.message : "Problem handoff could not be confirmed.",
    });
  }
});


enterpriseRouter.get("/worker/readiness", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!principal) {
    res.status(401).json({ state: "AUTHORIZATION_REQUIRED" });
    return;
  }
  if (!isEnterpriseSolutionReviewer(principal.role)) {
    res.status(403).json({ state: "WORKER_READINESS_AUTHORITY_REQUIRED" });
    return;
  }
  const worker = await probeEnterpriseWorkerReadiness();
  res.status(200).json({ state: "WORKER_READINESS", worker });
});

/** Human review is a separate, explicit authorization step; intake never auto-queues work. */
enterpriseRouter.post("/problems/:problemId/review", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!principal) {
    res.status(401).json({ state: "AUTHORIZATION_REQUIRED" });
    return;
  }
  if (!isEnterpriseSolutionReviewer(principal.role)) {
    res.status(403).json({ state: "HUMAN_REVIEW_AUTHORITY_REQUIRED" });
    return;
  }
  if (!RESOURCE_ID.test(req.params.problemId)) {
    res.status(400).json({ state: "INVALID_PROBLEM_ID" });
    return;
  }
  try {
    const review = validateEnterpriseReview(req.body);
    const result = await reviewEnterpriseProblem(
      { tenantId: principal.tenantId, userId: principal.userId },
      req.params.problemId,
      review,
    );
    res.status(200).json({
      state: "HUMAN_REVIEW_RECORDED",
      review: result,
      solution_job: review.decision === "ACCEPT_FOR_ANALYSIS" ? "ELIGIBLE_FOR_EXPLICIT_QUEUE_CREATION" : "NOT_AUTHORIZED",
    });
  } catch (error) {
    if (error instanceof TypeError) {
      res.status(400).json({ state: "INVALID_REVIEW", message: error.message });
      return;
    }
    if (error instanceof EnterpriseSolutionJobConflict) {
      res.status(409).json({ state: "REVIEW_CONFLICT", message: error.message });
      return;
    }
    if (error instanceof EnterpriseSolutionJobUnavailable) {
      res.status(503).json({ state: "PERSISTENCE_BLOCKED", message: error.message });
      return;
    }
    res.status(503).json({ state: "REVIEW_NOT_CONFIRMED" });
  }
});

/** Queue creation is a second explicit action and requires a persisted ACCEPT_FOR_ANALYSIS review. */
enterpriseRouter.post("/problems/:problemId/solution-jobs", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!principal) {
    res.status(401).json({ state: "AUTHORIZATION_REQUIRED" });
    return;
  }
  if (!isEnterpriseSolutionReviewer(principal.role)) {
    res.status(403).json({ state: "SOLUTION_JOB_AUTHORITY_REQUIRED" });
    return;
  }
  if (!RESOURCE_ID.test(req.params.problemId)) {
    res.status(400).json({ state: "INVALID_PROBLEM_ID" });
    return;
  }
  try {
    const workerReadiness = await probeEnterpriseWorkerReadiness();
    if (workerReadiness.status !== "CONFIGURED") {
      res.status(503).json({ state: "WORKER_NOT_READY", worker_readiness: workerReadiness });
      return;
    }
    const job = await createEnterpriseSolutionJob(
      { tenantId: principal.tenantId, userId: principal.userId },
      req.params.problemId,
    );
    const workItem = await loadEnterpriseWorkItem(
      { tenantId: principal.tenantId },
      String(job.id),
      "runtime",
    );
    if (!workItem) {
      res.status(503).json({ state: "WORKER_DISPATCH_BLOCKED", reason: "TENANT_SCOPED_WORK_ITEM_UNAVAILABLE" });
      return;
    }
    const dispatch = createEnterpriseWorkerDispatchToken({
      tenantId: principal.tenantId,
      jobId: String(job.id),
      workItem: workItem as Parameters<typeof createEnterpriseWorkerDispatchToken>[0]["workItem"],
    });
    // Phase 4 wiring fix: the worker service executes with alreadyStarted
    // semantics and requires the job reserved RUNNING with this worker/source
    // binding (as the customer-trial path already did). Without the
    // reservation every reviewer-dispatched job was rejected by the worker.
    await reserveEnterpriseSolutionJobDispatch({
      tenantId: principal.tenantId,
      jobId: String(job.id),
      workerId: dispatch.claims.worker_id,
      workerProfile: dispatch.claims.worker_profile,
      sourceSha256: dispatch.claims.source_sha256,
    });
    let execution;
    try {
      execution = await dispatchEnterpriseSolutionJobRemote(dispatch.token, String(job.id));
    } catch (dispatchError) {
      await blockEnterpriseSolutionJobDispatch({
        tenantId: principal.tenantId,
        jobId: String(job.id),
        workerId: dispatch.claims.worker_id,
        sourceSha256: dispatch.claims.source_sha256,
      }).catch(() => null);
      throw dispatchError;
    }
    res.status(200).json({
      state: "SOLUTION_JOB_DISPATCHED",
      job_id: job.id,
      execution,
      pipeline_stages_initialized: job.initialized_stages,
      worker_readiness: workerReadiness,
      publication_authorized: false,
      delivery_authorized: false,
      payments_enabled: false,
    });
  } catch (error) {
    if (error instanceof EnterpriseSolutionJobConflict) {
      res.status(409).json({ state: "SOLUTION_JOB_NOT_CREATED", message: error.message });
      return;
    }
    if (error instanceof EnterpriseSolutionJobUnavailable) {
      res.status(503).json({ state: "PERSISTENCE_BLOCKED", message: error.message });
      return;
    }
    res.status(503).json({ state: "SOLUTION_JOB_NOT_CONFIRMED" });
  }
});

/** Tenant-scoped readback for the exact solution job attached to a customer problem. */
enterpriseRouter.get("/problems/:problemId/solution-jobs/:jobId", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!principal) { res.status(401).json({ state: "AUTHORIZATION_REQUIRED" }); return; }
  if (!RESOURCE_ID.test(req.params.problemId) || !RESOURCE_ID.test(req.params.jobId)) {
    res.status(400).json({ state: "INVALID_PROBLEM_OR_JOB_ID" }); return;
  }
  try {
    const job = await getEnterpriseSolutionJob({ tenantId: principal.tenantId }, req.params.jobId);
    if (!job || String(job.problem_id) !== req.params.problemId) {
      res.status(404).json({ state: "SOLUTION_JOB_NOT_FOUND" }); return;
    }
    res.status(200).json({
      state: "TENANT_SCOPED_SOLUTION_JOB_READBACK",
      job,
      publication_authorized: false,
      delivery_authorized: false,
      production_deployment_authorized: false,
    });
  } catch (error) {
    res.status(503).json({ state: "SOLUTION_JOB_READBACK_BLOCKED", reason: error instanceof Error ? error.message : "unknown" });
  }
});

/** Final human decision is allowed only after all 21 stages passed; it grants no publish/deploy authority. */
enterpriseRouter.post("/solution-jobs/:jobId/review", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!principal) {
    res.status(401).json({ state: "AUTHORIZATION_REQUIRED" });
    return;
  }
  if (!isEnterpriseSolutionReviewer(principal.role)) {
    res.status(403).json({ state: "SOLUTION_REVIEW_AUTHORITY_REQUIRED" });
    return;
  }
  if (!RESOURCE_ID.test(req.params.jobId)) {
    res.status(400).json({ state: "INVALID_SOLUTION_JOB_ID" });
    return;
  }
  try {
    const review = validateEnterpriseSolutionReview(req.body);
    const result = await reviewEnterpriseSolutionJob(
      { tenantId: principal.tenantId, userId: principal.userId },
      req.params.jobId,
      review,
    );
    res.status(200).json({
      state: "FINAL_HUMAN_REVIEW_RECORDED",
      review: result,
      downstream_authority: "NOT_GRANTED",
      marketplace_publication: "NOT_AUTHORIZED",
      deployment: "NOT_AUTHORIZED",
    });
  } catch (error) {
    if (error instanceof TypeError) {
      res.status(400).json({ state: "INVALID_SOLUTION_REVIEW", message: error.message });
      return;
    }
    if (error instanceof EnterpriseSolutionJobConflict) {
      res.status(409).json({ state: "SOLUTION_REVIEW_CONFLICT", message: error.message });
      return;
    }
    if (error instanceof EnterpriseSolutionJobUnavailable) {
      res.status(503).json({ state: "PERSISTENCE_BLOCKED", message: error.message });
      return;
    }
    res.status(503).json({ state: "SOLUTION_REVIEW_NOT_CONFIRMED" });
  }
});


/** Runs a separately deployed integrity assessment. It cannot assert factual truth or authorize release. */
enterpriseRouter.post("/solution-jobs/:jobId/independent-assessment", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!principal) {
    res.status(401).json({ state: "AUTHORIZATION_REQUIRED" });
    return;
  }
  if (!RESOURCE_ID.test(req.params.jobId)) {
    res.status(400).json({ state: "INVALID_SOLUTION_JOB_ID" });
    return;
  }
  try {
    // The submitting customer may request Stage 5 for their own job after Stage 4.
    // This permission only initiates independent assessment; it never grants review,
    // approval, purchase, publication, or release authority.
    const ownedJob = isEnterpriseSolutionReviewer(principal.role)
      ? null
      : await getEnterpriseSolutionJob({ tenantId: principal.tenantId }, req.params.jobId);
    if (!mayRequestIndependentAssessment(principal.role, principal.userId, ownedJob?.created_by)) {
      res.status(403).json({ state: "CUSTOMER_JOB_OWNERSHIP_REQUIRED" });
      return;
    }
    const verifierResult = await requestIndependentIntegrityAssessment(principal, req.params.jobId);
    const persistence = await recordEnterpriseIntegrityAssessment({
      tenantId: principal.tenantId,
      jobId: req.params.jobId,
      assessment: verifierResult.assessment as Parameters<typeof recordEnterpriseIntegrityAssessment>[0]["assessment"],
    });
    let signedVerification: Record<string, unknown> = {
      status: "NOT_ISSUED",
      reason: verifierResult.signingStatus,
    };
    if (verifierResult.signedAttestationToken) {
      const verified = await verifyEnterpriseVerifierAttestation(
        verifierResult.signedAttestationToken,
        await enterpriseVerifierTrust(),
      );
      const signedRecord = await recordEnterpriseVerifierAttestation(verified);
      signedVerification = { status: "PERSISTED", id: signedRecord.id, verdict: signedRecord.verdict };
    }
    // Stage 22 becomes eligible only now (signed attestation persisted);
    // upgrade the BLOCKED completion record idempotently. Never throws.
    const stage22 = signedVerification.status === "PERSISTED"
      ? await ensureStage22ForVerifiedJob({ tenantId: principal.tenantId, jobId: req.params.jobId })
          .catch(() => null)
      : null;
    res.status(200).json({
      state: "INDEPENDENT_INTEGRITY_ASSESSMENT_COMPLETE",
      assessment: verifierResult.assessment,
      persistence: { status: "PERSISTED", id: persistence.id },
      signed_verification: signedVerification,
      factual_verification: "UNVERIFIED",
      release_authorization: "BLOCKED",
      production_signature: signedVerification.status === "PERSISTED" ? "INTEGRITY_ATTESTATION_ISSUED" : "NOT_ISSUED",
      stage22_status: stage22?.stage22_status ?? null,
      productId: stage22?.productId ?? null,
      productUrl: stage22?.productUrl ?? null,
      productStatus: stage22?.productStatus ?? null,
      artifactSha256: stage22?.artifactSha256 ?? null,
      stage22_blockers: stage22?.stage22_blockers ?? [],
    });
  } catch (error) {
    if (error instanceof EnterpriseSolutionJobUnavailable) {
      res.status(503).json({ state: "INDEPENDENT_ASSESSMENT_BLOCKED", message: error.message });
      return;
    }
    if (error instanceof EnterpriseSolutionJobConflict) {
      res.status(409).json({ state: "INDEPENDENT_ASSESSMENT_INPUT_INCOMPLETE", message: error.message });
      return;
    }
    res.status(503).json({ state: "INDEPENDENT_ASSESSMENT_NOT_CONFIRMED" });
  }
});

/** Customer-safe evidence is withheld until source artifact, independent verifier, and human review gates pass. */
/** Reviewer-invoked fail-closed reaper for RUNNING jobs whose worker died. */
enterpriseRouter.post("/solution-jobs/:jobId/reap-stale", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!principal) { res.status(401).json({ state: "AUTHORIZATION_REQUIRED" }); return; }
  if (!isEnterpriseSolutionReviewer(principal.role)) {
    res.status(403).json({ state: "REAPER_AUTHORITY_REQUIRED" }); return;
  }
  if (!RESOURCE_ID.test(req.params.jobId)) {
    res.status(400).json({ state: "INVALID_SOLUTION_JOB_ID" }); return;
  }
  try {
    const result = await reapStaleEnterpriseSolutionJob({
      tenantId: principal.tenantId, jobId: req.params.jobId,
    });
    res.status(200).json({ state: result.reaped ? "STALE_JOB_BLOCKED" : "JOB_NOT_STALE", ...result });
  } catch {
    res.status(503).json({ state: "REAPER_NOT_CONFIRMED", reason: "Migration 0044 heartbeat column may not be applied yet." });
  }
});

enterpriseRouter.get("/solution-jobs/:jobId/customer-evidence", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Pragma", "no-cache");
  if (!principal) {
    res.status(401).json({ state: "AUTHORIZATION_REQUIRED" });
    return;
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(req.params.jobId)) {
    res.status(400).json({ state: "INVALID_SOLUTION_JOB_ID" });
    return;
  }
  try {
    const evidence = await getEnterpriseCustomerEvidence(
      { tenantId: principal.tenantId },
      req.params.jobId,
    );
    if (!evidence) {
      res.status(409).json({
        state: "CUSTOMER_EVIDENCE_NOT_RELEASED",
        required: [
          "PERSISTED_SOURCE_ARTIFACT",
          "INDEPENDENT_VERIFIER_ATTESTATION",
          "HUMAN_REVIEW_ACCEPTED",
          "ALL_21_STAGE_RECEIPTS_PASSED",
        ],
      });
      return;
    }
    res.status(200).json(evidence);
  } catch (error) {
    if (error instanceof EnterpriseSolutionJobUnavailable) {
      res.status(503).json({ state: "PERSISTENCE_BLOCKED" });
      return;
    }
    res.status(503).json({ state: "CUSTOMER_EVIDENCE_READ_NOT_CONFIRMED" });
  }
});

enterpriseRouter.get("/solution-jobs/:jobId", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!principal) {
    res.status(401).json({ state: "AUTHORIZATION_REQUIRED" });
    return;
  }
  if (!RESOURCE_ID.test(req.params.jobId)) {
    res.status(400).json({ state: "INVALID_SOLUTION_JOB_ID" });
    return;
  }
  try {
    const job = await getEnterpriseSolutionJob({ tenantId: principal.tenantId }, req.params.jobId);
    if (!job) {
      res.status(404).json({ state: "SOLUTION_JOB_NOT_FOUND" });
      return;
    }
    res.status(200).json({
      state: "TENANT_SCOPED_SOLUTION_JOB",
      job,
      worker_dispatch: enterpriseWorkerRemoteConfigured() ? "CONFIGURED_FAIL_CLOSED" : "NOT_CONFIGURED",
      publication_authorization: "NOT_GRANTED",
    });
  } catch (error) {
    if (error instanceof EnterpriseSolutionJobUnavailable) {
      res.status(503).json({ state: "PERSISTENCE_BLOCKED", message: error.message });
      return;
    }
    res.status(503).json({ state: "SOLUTION_JOB_READ_NOT_CONFIRMED" });
  }
});

/** Generate a deterministic, tenant-scoped proposal draft after human review and queue creation. */
enterpriseRouter.post("/solution-jobs/:jobId/proposal", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!principal) {
    res.status(401).json({ state: "AUTHORIZATION_REQUIRED" });
    return;
  }
  if (!isEnterpriseSolutionReviewer(principal.role)) {
    res.status(403).json({ state: "SOLUTION_PROPOSAL_AUTHORITY_REQUIRED" });
    return;
  }
  if (!RESOURCE_ID.test(req.params.jobId)) {
    res.status(400).json({ state: "INVALID_SOLUTION_JOB_ID" });
    return;
  }
  try {
    const result = await createEnterpriseSolutionProposal(
      { tenantId: principal.tenantId, userId: principal.userId },
      req.params.jobId,
    );
    res.status(201).json({
      state: "SOLUTION_PROPOSAL_GENERATED",
      proposal: result.proposal,
      evidence_status: "HYPOTHESIS_ONLY",
      independent_verification: "NOT_PERFORMED",
      customer_release: "NOT_AUTHORIZED",
      publication_authorization: "NOT_GRANTED",
      payments_enabled: false,
    });
  } catch (error) {
    if (error instanceof EnterpriseSolutionJobConflict) {
      res.status(409).json({ state: "SOLUTION_PROPOSAL_NOT_AVAILABLE", message: error.message });
      return;
    }
    if (error instanceof EnterpriseSolutionJobUnavailable) {
      res.status(503).json({ state: "PERSISTENCE_BLOCKED" });
      return;
    }
    res.status(503).json({ state: "SOLUTION_PROPOSAL_NOT_CONFIRMED" });
  }
});

enterpriseRouter.get("/solution-jobs/:jobId/proposal", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!principal) {
    res.status(401).json({ state: "AUTHORIZATION_REQUIRED" });
    return;
  }
  if (!RESOURCE_ID.test(req.params.jobId)) {
    res.status(400).json({ state: "INVALID_SOLUTION_JOB_ID" });
    return;
  }
  try {
    const proposal = await getEnterpriseSolutionProposal(
      { tenantId: principal.tenantId },
      req.params.jobId,
    );
    if (!proposal) {
      res.status(404).json({ state: "SOLUTION_PROPOSAL_NOT_FOUND" });
      return;
    }
    res.status(200).json({
      state: "TENANT_SCOPED_SOLUTION_PROPOSAL",
      proposal: proposal.proposal,
      evidence_status: proposal.evidence_status,
      independent_verification: "NOT_PERFORMED",
      customer_release: "NOT_AUTHORIZED",
      publication_authorization: "NOT_GRANTED",
      payments_enabled: false,
    });
  } catch (error) {
    if (error instanceof EnterpriseSolutionJobUnavailable) {
      res.status(503).json({ state: "PERSISTENCE_BLOCKED" });
      return;
    }
    res.status(503).json({ state: "SOLUTION_PROPOSAL_READ_NOT_CONFIRMED" });
  }
});

enterpriseRouter.get("/solution-jobs/:jobId/evidence", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!principal) {
    res.status(401).json({ state: "AUTHORIZATION_REQUIRED" });
    return;
  }
  if (!RESOURCE_ID.test(req.params.jobId)) {
    res.status(400).json({ state: "INVALID_SOLUTION_JOB_ID" });
    return;
  }
  try {
    const released = await getEnterpriseCustomerEvidence({ tenantId: principal.tenantId }, req.params.jobId);
    if (!released) {
      res.status(409).json({
        state: "CUSTOMER_EVIDENCE_NOT_RELEASED",
        required: [
          "PERSISTED_SOURCE_ARTIFACT",
          "INDEPENDENT_VERIFIER_ATTESTATION",
          "HUMAN_REVIEW_ACCEPTED",
          "ALL_21_STAGE_RECEIPTS_PASSED",
        ],
      });
      return;
    }
    res.status(200).json({
      state: "CUSTOMER_EVIDENCE",
      productId: released.productId, productUrl: released.productUrl,
      productStatus: released.productStatus, productAvailability: released.productAvailability,
      artifactSha256: released.artifactSha256, releaseAuthorization: released.releaseAuthorization,
      evidence: projectEnterpriseCustomerEvidence({
        id: released.job_id,
        problem_id: released.job_id,
        status: "HUMAN_REVIEW_ACCEPTED",
        stages: released.stages.map(stage => ({
          stage_number: stage.stage_number,
          stage_name: stage.stage_name,
          status: stage.status,
          customer_evidence: stage.evidence,
        })),
      }),
    });
  } catch (error) {
    if (error instanceof EnterpriseSolutionJobUnavailable) {
      res.status(503).json({ state: "PERSISTENCE_BLOCKED", message: error.message });
      return;
    }
    res.status(503).json({ state: "EVIDENCE_NOT_CONFIRMED" });
  }
});


/** Stage 22 product readback: authenticated, tenant-scoped. Availability/release are labelled, never implied published. */
enterpriseRouter.get("/products/:productId", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!principal) { res.status(401).json({ state: "AUTHORIZATION_REQUIRED" }); return; }
  try {
    const product = await getStage22Product({ tenantId: principal.tenantId }, req.params.productId);
    if (!product) { res.status(404).json({ state: "PRODUCT_NOT_FOUND" }); return; }
    const { object_key: _objectKey, ...customerSafe } = product;
    // CamelCase manifest contract consumed by solvex-terminal-ui gateway.
    // tenantId is the verified principal tenant (record is tenant-scoped by RLS + query).
    const manifest = {
      productId: product.product_id, tenantId: principal.tenantId,
      title: String((product.manifest as Record<string, unknown>)?.title ?? product.product_id),
      productType: product.product_type, availability: product.availability,
      releaseAuthorization: product.release_authorization,
      artifactSha256: product.artifact_sha256, bundleSha256: product.bundle_sha256,
      evidenceSha256: product.source_sha256, problemId: product.problem_id,
      solutionJobId: product.solution_job_id, status: product.status,
    };
    res.status(200).json({ state: "TENANT_SCOPED_STAGE22_PRODUCT", product: customerSafe, manifest, ...manifest,
      publication_authorized: false, deployment_authorized: false });
  } catch (error) {
    res.status(503).json({ state: "PRODUCT_READBACK_BLOCKED", reason: error instanceof Error ? error.message : "unknown" });
  }
});

/**
 * Tenant-scoped artifact readback verification: loads the product record
 * inside the caller's tenant, reads the real stored bundle bytes from the
 * artifact store, and compares SHA-256 against the database record.
 * MATCH / MISMATCH / BLOCKED are reported distinctly; cross-tenant
 * products are indistinguishable from absent ones (404).
 */
enterpriseRouter.get("/products/:productId/verify-artifact", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!principal) { res.status(401).json({ state: "AUTHORIZATION_REQUIRED" }); return; }
  try {
    const product = await getStage22Product({ tenantId: principal.tenantId }, req.params.productId);
    if (!product) { res.status(404).json({ state: "PRODUCT_NOT_FOUND", verification: "BLOCKED" }); return; }
    let store;
    try {
      store = createS3EnterpriseArtifactStore();
    } catch {
      res.status(200).json({
        state: "STAGE22_ARTIFACT_VERIFICATION", verification: "BLOCKED",
        productId: product.product_id, productUrl: `/products/${product.product_id}`,
        productStatus: product.status, productAvailability: product.availability,
        artifactSha256: product.artifact_sha256, releaseAuthorization: product.release_authorization,
        expectedBundleSha256: product.bundle_sha256, actualBundleSha256: null,
        reason: "ARTIFACT_STORE_NOT_CONFIGURED",
        publication_authorized: false, deployment_authorized: false,
      });
      return;
    }
    const verification = await verifyStage22ArtifactReadback({
      tenantId: principal.tenantId, record: product, store,
    });
    res.status(200).json({
      state: "STAGE22_ARTIFACT_VERIFICATION",
      verification: verification.status,
      productId: verification.productId,
      productUrl: verification.productId ? `/products/${verification.productId}` : null,
      productStatus: product.status, productAvailability: product.availability,
      artifactSha256: product.artifact_sha256,
      releaseAuthorization: product.release_authorization,
      expectedBundleSha256: verification.expectedBundleSha256,
      actualBundleSha256: verification.actualBundleSha256,
      expectedArtifactSha256: verification.expectedArtifactSha256,
      actualArtifactSha256: verification.actualArtifactSha256,
      sizeBytes: verification.sizeBytes,
      reason: verification.reason,
      publication_authorized: false, deployment_authorized: false,
    });
  } catch (error) {
    res.status(503).json({ state: "PRODUCT_VERIFICATION_BLOCKED", verification: "BLOCKED", reason: error instanceof Error ? error.message : "unknown" });
  }
});

/** Open the actual generated product (web UI) full-screen. Tenant-checked server-side. */
enterpriseRouter.get("/products/:productId/open", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!principal) { res.status(401).json({ state: "AUTHORIZATION_REQUIRED" }); return; }
  try {
    const found = await readStage22ProductBytes({ tenantId: principal.tenantId }, req.params.productId);
    if (!found) { res.status(404).json({ state: "PRODUCT_NOT_FOUND" }); return; }
    if (found.record.product_type !== "web_app") {
      res.status(200).json({ state: "PRODUCT_NOT_VISUAL", product_type: found.record.product_type,
        artifact_sha256: found.record.artifact_sha256, availability: found.record.availability,
        release_authorization: found.record.release_authorization,
        download: `/products/${found.record.product_id}/download` });
      return;
    }
    const html = extractZipStoreEntry(found.bytes, "index.html");
    if (!html) { res.status(503).json({ state: "PRODUCT_ENTRYPOINT_MISSING" }); return; }
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'");
    res.status(200).send(html);
  } catch (error) {
    res.status(503).json({ state: "PRODUCT_OPEN_BLOCKED", reason: error instanceof Error ? error.message : "unknown" });
  }
});

/** Download the verified product bundle. Tenant-checked, digest-verified on read. */
enterpriseRouter.get("/products/:productId/download", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!principal) { res.status(401).json({ state: "AUTHORIZATION_REQUIRED" }); return; }
  try {
    const found = await readStage22ProductBytes({ tenantId: principal.tenantId }, req.params.productId);
    if (!found) { res.status(404).json({ state: "PRODUCT_NOT_FOUND" }); return; }
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", `attachment; filename="${found.record.product_id}.zip"`);
    res.setHeader("X-SOLVEX-Artifact-SHA256", found.record.artifact_sha256 ?? "");
    res.status(200).send(found.bytes);
  } catch (error) {
    res.status(503).json({ state: "PRODUCT_DOWNLOAD_BLOCKED", reason: error instanceof Error ? error.message : "unknown" });
  }
});

/** Public catalog projection: canonical published lifecycle records only. */
enterpriseRouter.get("/marketplace/catalog", async (_req, res) => {
  res.setHeader("Cache-Control", "public, max-age=60, stale-while-revalidate=300");
  try {
    const { hydrateMarketplaceLifecycleStore } = await import("./marketplace-lifecycle.js");
    const { listPublishedLifecycleRecords } = await import("./marketplace-lifecycle-store.js");
    const { projectPublicMarketplaceProduct } = await import("./marketplace-customer-projection.js");
    await hydrateMarketplaceLifecycleStore();
    const products = listPublishedLifecycleRecords()
      .filter(record => record.verdict?.verdict === "VERIFIED")
      .map(record => {
        const product = projectPublicMarketplaceProduct(record);
        return {
          ...product,
          shortDescription: product.description.slice(0, 240),
          evidenceBundleSha256: product.evidenceSha256,
          approvedForCommercialRelease: true,
          purpose: product.description,
          problemAddressed: product.description,
          capabilities: [],
          features: [],
          compatibility: [],
        };
      });
    res.status(200).json({
      state: "AUTHORITATIVE_PUBLISHED_CATALOG",
      products,
      execution_authorized: false,
    });
  } catch {
    res.setHeader("Cache-Control", "no-store");
    res.status(503).json({
      state: "AUTHORITATIVE_CATALOG_UNAVAILABLE",
      products: [],
      execution_authorized: false,
    });
  }
});

/** Seller-only tenant view. Candidate metadata and evidence digests are not public. */
enterpriseRouter.get("/marketplace/candidates", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!principal) { res.status(401).json({ state: "AUTHORIZATION_REQUIRED" }); return; }
  try {
    const candidates = await listTenantMarketplaceCandidates(principal.tenantId);
    res.status(200).json({
      state: "TENANT_SCOPED_MARKETPLACE_CANDIDATES",
      candidates: candidates.map((candidate: Record<string, unknown>) => ({
        id: String(candidate.id),
        solutionJobId: String(candidate.solution_job_id),
        problemId: String(candidate.problem_id),
        title: String(candidate.title),
        description: String(candidate.description),
        category: String(candidate.category),
        sourceSha256: String(candidate.source_sha256),
        evidenceBundleSha256: String(candidate.evidence_bundle_sha256),
        verificationScope: String(candidate.verification_scope),
        productCorrectnessState: String(candidate.product_correctness_state),
        status: String(candidate.status),
        priceCents: candidate.price_cents === null ? null : Number(candidate.price_cents),
        currency: String(candidate.currency),
        publicationBlockedReason: candidate.product_correctness_state === "VERIFIED"
          ? null : "PRODUCT_CORRECTNESS_VERIFICATION_REQUIRED",
        executionAuthorized: false,
      })),
    });
  } catch {
    res.status(503).json({ state: "MARKETPLACE_CANDIDATES_UNAVAILABLE", candidates: [] });
  }
});

/** OWNER/ADMIN may set commercial pricing; this does not publish or authorize execution. */
enterpriseRouter.patch("/marketplace/candidates/:candidateId/pricing", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!principal) { res.status(401).json({ state: "AUTHORIZATION_REQUIRED" }); return; }
  if (!isEnterpriseSolutionReviewer(principal.role)) {
    res.status(403).json({ state: "OWNER_OR_ADMIN_REQUIRED" }); return;
  }
  if (!RESOURCE_ID.test(req.params.candidateId)) {
    res.status(400).json({ state: "INVALID_MARKETPLACE_CANDIDATE_ID" }); return;
  }
  try {
    const result = await setMarketplaceCandidatePrice({
      tenantId: principal.tenantId,
      candidateId: req.params.candidateId,
      priceCents: req.body?.priceCents,
      currency: typeof req.body?.currency === "string" ? req.body.currency : "",
    });
    res.status(200).json({ state: "CANDIDATE_PRICED_NOT_PUBLISHED", candidate: result, execution_authorized: false });
  } catch (error) {
    if (error instanceof TypeError) { res.status(400).json({ state: "INVALID_CANDIDATE_PRICE", reason: error.message }); return; }
    res.status(409).json({ state: "CANDIDATE_PRICING_NOT_CONFIRMED", reason: error instanceof Error ? error.message : "unknown" });
  }
});

/** Publication is a distinct OWNER/ADMIN decision and requires product-correctness proof. */
enterpriseRouter.post("/marketplace/candidates/:candidateId/publication-approval", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!principal) { res.status(401).json({ state: "AUTHORIZATION_REQUIRED" }); return; }
  if (!isEnterpriseSolutionReviewer(principal.role)) {
    res.status(403).json({ state: "OWNER_OR_ADMIN_REQUIRED" }); return;
  }
  if (!RESOURCE_ID.test(req.params.candidateId)) {
    res.status(400).json({ state: "INVALID_MARKETPLACE_CANDIDATE_ID" }); return;
  }
  const notes = req.body?.notes === undefined ? "" : req.body.notes;
  if (typeof notes !== "string" || notes.length > 2000) {
    res.status(400).json({ state: "INVALID_PUBLICATION_REVIEW_NOTES" }); return;
  }
  try {
    const result = await approveMarketplaceCandidatePublication({
      tenantId: principal.tenantId,
      candidateId: req.params.candidateId,
      reviewerId: principal.userId,
      reviewerRole: principal.role,
      notes,
    });
    res.status(200).json({
      state: "MARKETPLACE_PUBLICATION_APPROVED",
      candidate: result,
      execution_authorized: false,
    });
  } catch (error) {
    if (error instanceof MarketplaceCatalogConflict) {
      res.status(409).json({ state: "PUBLICATION_BLOCKED", reason: error.message, execution_authorized: false });
      return;
    }
    res.status(503).json({ state: "PUBLICATION_NOT_CONFIRMED", execution_authorized: false });
  }
});

/**
 * Scoring entry. Authority comes from the signed one-time dispatch, not from
 * the request body or a tenant header. This route does not attest verification.
 */
enterpriseRouter.post("/internal/solution-jobs/:jobId/run", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (workerAuthorityBodyRejected(req.body)) {
    res.status(400).json({ state: "WORKER_AUTHORITY_REJECTED" });
    return;
  }
  const authorization = req.get("authorization") ?? "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
  if (!token) {
    res.status(401).json({ state: "WORKER_AUTHENTICATION_REQUIRED" });
    return;
  }
  if (!enterpriseWorkerRemoteConfigured()) {
    res.status(503).json({ state: "WORKER_NOT_CONFIGURED" });
    return;
  }
  if (!RESOURCE_ID.test(req.params.jobId)) {
    res.status(400).json({ state: "INVALID_WORKER_TARGET" });
    return;
  }
  try {
    const result = await dispatchEnterpriseSolutionJobRemote(token, req.params.jobId);
    res.status(200).json(result);
  } catch (error) {
    if (error instanceof EnterpriseRemoteWorkerDispatchError) {
      const status = [401, 403, 409, 503].includes(error.status) ? error.status : 503;
      res.status(status).json({ state: error.state });
      return;
    }
    if (error instanceof EnterpriseSolutionJobConflict) {
      res.status(409).json({ state: "SOLUTION_JOB_NOT_RUN" });
      return;
    }
    if (error instanceof EnterpriseSolutionJobUnavailable) {
      res.status(503).json({ state: "WORKER_DISPATCH_UNCONFIRMED" });
      return;
    }
    res.status(503).json({ state: "SOLUTION_JOB_NOT_SCORED" });
  }
});
