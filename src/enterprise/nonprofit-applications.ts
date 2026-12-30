import { createHash, randomUUID } from "node:crypto";
import { applyNonprofitChargeWaiver } from "./marketplace-pricing-engine.js";

export type NonprofitApplicationStatus = "SUBMITTED" | "APPROVED" | "REJECTED";
export type NonprofitEntitlementStatus = "ACTIVE" | "EXPIRED" | "REVOKED";

export interface NonprofitProofDocument {
  fileName: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
  bytes: Uint8Array;
}

export interface NonprofitApplication {
  id: string;
  statusTokenSha256: string;
  organizationLegalName: string;
  country: string;
  registrationId: string;
  website: string;
  contactName: string;
  contactEmail: string;
  missionSummary: string;
  intendedUse: string;
  proofDocument: NonprofitProofDocument | null;
  status: NonprofitApplicationStatus;
  reviewReason: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  tenantId: string | null;
  createdAt: string;
}

export interface NonprofitEntitlement {
  id: string;
  applicationId: string;
  tenantId: string;
  status: NonprofitEntitlementStatus;
  approvedBy: string;
  approvedAt: string;
  expiresAt: string;
  revokedAt: string | null;
  revocationReason: string | null;
}

export interface NonprofitAuditEvent {
  id: string;
  entitlementId: string | null;
  applicationId: string;
  action: string;
  actor: string;
  reason: string;
  createdAt: string;
}

const applications = new Map<string, NonprofitApplication>();
const entitlements = new Map<string, NonprofitEntitlement>();
const audit: NonprofitAuditEvent[] = [];
const submissionsByKey = new Map<string, number[]>();

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const COUNTRY = /^[A-Z]{2}$/;

export function resetNonprofitStore(): void {
  applications.clear();
  entitlements.clear();
  audit.length = 0;
  submissionsByKey.clear();
}

function sha256(value: string | Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

export function validateNonprofitApplication(input: unknown): {
  organizationLegalName: string;
  country: string;
  registrationId: string;
  website: string;
  contactName: string;
  contactEmail: string;
  missionSummary: string;
  intendedUse: string;
  websiteHoneypot: string;
} {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new TypeError("INVALID_REQUEST");
  const body = input as Record<string, unknown>;
  const organizationLegalName = typeof body.organizationLegalName === "string" ? body.organizationLegalName.trim() : "";
  const country = typeof body.country === "string" ? body.country.trim().toUpperCase() : "";
  const registrationId = typeof body.registrationId === "string" ? body.registrationId.trim() : "";
  const website = typeof body.website === "string" ? body.website.trim() : "";
  const contactName = typeof body.contactName === "string" ? body.contactName.trim() : "";
  const contactEmail = typeof body.contactEmail === "string" ? body.contactEmail.trim().toLowerCase() : "";
  const missionSummary = typeof body.missionSummary === "string" ? body.missionSummary.trim() : "";
  const intendedUse = typeof body.intendedUse === "string" ? body.intendedUse.trim() : "";
  const websiteHoneypot = typeof body.companyWebsite === "string" ? body.companyWebsite : "";
  if (organizationLegalName.length < 2 || organizationLegalName.length > 200) throw new TypeError("INVALID_ORGANIZATION_LEGAL_NAME");
  if (!COUNTRY.test(country)) throw new TypeError("INVALID_COUNTRY");
  if (registrationId.length < 3 || registrationId.length > 64) throw new TypeError("INVALID_REGISTRATION_ID");
  if (website && (website.length > 300 || !/^https:\/\/[A-Za-z0-9.-]+\.[A-Za-z]{2,}(\/.*)?$/.test(website))) {
    throw new TypeError("INVALID_WEBSITE");
  }
  if (contactName.length < 2 || contactName.length > 120) throw new TypeError("INVALID_CONTACT_NAME");
  if (contactEmail.length > 254 || !EMAIL.test(contactEmail)) throw new TypeError("INVALID_CONTACT_EMAIL");
  if (missionSummary.length < 20 || missionSummary.length > 4000) throw new TypeError("INVALID_MISSION_SUMMARY");
  if (intendedUse.length < 20 || intendedUse.length > 4000) throw new TypeError("INVALID_INTENDED_USE");
  return {
    organizationLegalName, country, registrationId, website, contactName, contactEmail,
    missionSummary, intendedUse, websiteHoneypot,
  };
}

export function validateNonprofitProofDocument(input: {
  fileName: string;
  contentType: string;
  bytes: Uint8Array;
}): NonprofitProofDocument {
  const allowed = new Set(["application/pdf", "image/png", "image/jpeg", "text/plain"]);
  if (!input.fileName || input.fileName.length > 180) throw new TypeError("INVALID_PROOF_FILE_NAME");
  if (!allowed.has(input.contentType)) throw new TypeError("INVALID_PROOF_CONTENT_TYPE");
  if (input.bytes.byteLength < 1 || input.bytes.byteLength > 512 * 1024) throw new TypeError("INVALID_PROOF_SIZE");
  return {
    fileName: input.fileName,
    contentType: input.contentType,
    sizeBytes: input.bytes.byteLength,
    sha256: sha256(input.bytes),
    bytes: input.bytes,
  };
}

export function assertNonprofitSubmissionRateLimit(key: string, now = Date.now()): void {
  const windowMs = 60 * 60 * 1000;
  const recent = (submissionsByKey.get(key) ?? []).filter(stamp => now - stamp < windowMs);
  if (recent.length >= 5) throw new Error("NONPROFIT_APPLICATION_RATE_LIMITED");
  recent.push(now);
  submissionsByKey.set(key, recent);
}

export function submitNonprofitApplication(input: {
  fields: ReturnType<typeof validateNonprofitApplication>;
  proofDocument?: NonprofitProofDocument | null;
  rateLimitKey: string;
}): { applicationId: string; statusToken: string; status: NonprofitApplicationStatus } {
  if (input.fields.websiteHoneypot.trim()) {
    return { applicationId: randomUUID(), statusToken: randomUUID(), status: "SUBMITTED" };
  }
  assertNonprofitSubmissionRateLimit(input.rateLimitKey);
  const statusToken = randomUUID();
  const application: NonprofitApplication = {
    id: randomUUID(),
    statusTokenSha256: sha256(statusToken),
    organizationLegalName: input.fields.organizationLegalName,
    country: input.fields.country,
    registrationId: input.fields.registrationId,
    website: input.fields.website,
    contactName: input.fields.contactName,
    contactEmail: input.fields.contactEmail,
    missionSummary: input.fields.missionSummary,
    intendedUse: input.fields.intendedUse,
    proofDocument: input.proofDocument ?? null,
    status: "SUBMITTED",
    reviewReason: null,
    reviewedBy: null,
    reviewedAt: null,
    tenantId: null,
    createdAt: new Date().toISOString(),
  };
  applications.set(application.id, application);
  audit.push({
    id: randomUUID(),
    entitlementId: null,
    applicationId: application.id,
    action: "SUBMITTED",
    actor: "public-applicant",
    reason: "",
    createdAt: application.createdAt,
  });
  return { applicationId: application.id, statusToken, status: "SUBMITTED" };
}

export function readNonprofitApplicationStatus(applicationId: string, statusToken: string) {
  const application = applications.get(applicationId);
  if (!application || application.statusTokenSha256 !== sha256(statusToken)) return null;
  return {
    applicationId: application.id,
    status: application.status,
    reviewReason: application.status === "REJECTED" ? application.reviewReason : null,
  };
}

export function listNonprofitApplicationsForAdmin() {
  return [...applications.values()].map(application => ({
    id: application.id,
    organizationLegalName: application.organizationLegalName,
    country: application.country,
    registrationId: application.registrationId,
    website: application.website,
    contactName: application.contactName,
    contactEmail: application.contactEmail,
    missionSummary: application.missionSummary,
    intendedUse: application.intendedUse,
    proofDocumentSha256: application.proofDocument?.sha256 ?? null,
    status: application.status,
    tenantId: application.tenantId,
    createdAt: application.createdAt,
  }));
}

export function reviewNonprofitApplication(input: {
  applicationId: string;
  decision: "APPROVE" | "REJECT";
  reason: string;
  reviewerId: string;
  reviewerRole: string;
  tenantId: string;
  expiresAt?: string;
}): { application: NonprofitApplication; entitlement: NonprofitEntitlement | null } {
  if (!["OWNER", "ADMIN"].includes(input.reviewerRole.toUpperCase())) {
    throw new Error("OWNER_OR_ADMIN_REQUIRED");
  }
  if (!input.reason.trim() || input.reason.length > 2000) throw new TypeError("INVALID_REVIEW_REASON");
  const application = applications.get(input.applicationId);
  if (!application) throw new Error("APPLICATION_NOT_FOUND");
  if (application.status !== "SUBMITTED") throw new Error("APPLICATION_ALREADY_REVIEWED");
  application.reviewedBy = input.reviewerId;
  application.reviewedAt = new Date().toISOString();
  application.reviewReason = input.reason.trim();
  if (input.decision === "REJECT") {
    application.status = "REJECTED";
    audit.push({
      id: randomUUID(), entitlementId: null, applicationId: application.id,
      action: "REJECTED", actor: input.reviewerId, reason: application.reviewReason, createdAt: application.reviewedAt,
    });
    return { application, entitlement: null };
  }
  if (!input.tenantId.trim()) throw new TypeError("TENANT_ID_REQUIRED_FOR_APPROVAL");
  application.status = "APPROVED";
  application.tenantId = input.tenantId;
  const expiresAt = input.expiresAt ?? new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();
  const entitlement: NonprofitEntitlement = {
    id: randomUUID(),
    applicationId: application.id,
    tenantId: input.tenantId,
    status: "ACTIVE",
    approvedBy: input.reviewerId,
    approvedAt: application.reviewedAt,
    expiresAt,
    revokedAt: null,
    revocationReason: null,
  };
  entitlements.set(entitlement.id, entitlement);
  audit.push({
    id: randomUUID(), entitlementId: entitlement.id, applicationId: application.id,
    action: "APPROVED", actor: input.reviewerId, reason: application.reviewReason, createdAt: application.reviewedAt,
  });
  return { application, entitlement };
}

export function revokeNonprofitEntitlement(input: {
  entitlementId: string;
  reason: string;
  reviewerId: string;
  reviewerRole: string;
}): NonprofitEntitlement {
  if (!["OWNER", "ADMIN"].includes(input.reviewerRole.toUpperCase())) throw new Error("OWNER_OR_ADMIN_REQUIRED");
  const entitlement = entitlements.get(input.entitlementId);
  if (!entitlement) throw new Error("ENTITLEMENT_NOT_FOUND");
  entitlement.status = "REVOKED";
  entitlement.revokedAt = new Date().toISOString();
  entitlement.revocationReason = input.reason.trim();
  audit.push({
    id: randomUUID(), entitlementId: entitlement.id, applicationId: entitlement.applicationId,
    action: "REVOKED", actor: input.reviewerId, reason: entitlement.revocationReason ?? "", createdAt: entitlement.revokedAt,
  });
  return entitlement;
}

export function renewNonprofitEntitlement(input: {
  entitlementId: string;
  expiresAt: string;
  reviewerId: string;
  reviewerRole: string;
}): NonprofitEntitlement {
  if (!["OWNER", "ADMIN"].includes(input.reviewerRole.toUpperCase())) throw new Error("OWNER_OR_ADMIN_REQUIRED");
  const entitlement = entitlements.get(input.entitlementId);
  if (!entitlement || entitlement.status === "REVOKED") throw new Error("ENTITLEMENT_NOT_RENEWABLE");
  if (!Number.isFinite(Date.parse(input.expiresAt))) throw new TypeError("INVALID_EXPIRY");
  entitlement.status = "ACTIVE";
  entitlement.expiresAt = input.expiresAt;
  audit.push({
    id: randomUUID(), entitlementId: entitlement.id, applicationId: entitlement.applicationId,
    action: "RENEWED", actor: input.reviewerId, reason: input.expiresAt, createdAt: new Date().toISOString(),
  });
  return entitlement;
}

export function activeNonprofitEntitlementForTenant(tenantId: string, now = Date.now()): NonprofitEntitlement | null {
  for (const entitlement of entitlements.values()) {
    if (entitlement.tenantId !== tenantId) continue;
    if (entitlement.status === "REVOKED") continue;
    if (Date.parse(entitlement.expiresAt) <= now) {
      entitlement.status = "EXPIRED";
      continue;
    }
    if (entitlement.status === "ACTIVE") return entitlement;
  }
  return null;
}

export function chargeForTenant(tenantId: string, listedPriceCents: number) {
  const entitlement = activeNonprofitEntitlementForTenant(tenantId);
  return applyNonprofitChargeWaiver({
    listedPriceCents,
    entitlementId: entitlement?.id ?? null,
  });
}

export function listNonprofitAuditEvents() {
  return [...audit];
}
