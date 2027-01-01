/**
 * Single-text problem intake -> 17-section engineering spec extraction.
 * Deterministic, zero-AI. Customers submit one natural-language problem;
 * headings are accepted if present but never required. Content is validated,
 * not formatting: placeholder/empty sections are reported as exact missing
 * fields (BLOCKED) and requirements are never invented.
 * Original input is hash-bound to the extracted spec.
 */
import { createHash } from "node:crypto";
import {
  ENGINEERING_SPEC_FIELDS,
  validateEnterpriseEngineeringSpec,
  type EnterpriseEngineeringSpec,
} from "./persistence.js";

export type IntakeExtractionResult =
  | {
      ok: true;
      spec: EnterpriseEngineeringSpec;
      originalSha256: string;
      specSha256: string;
      extraction: Record<string, "heading" | "sentence" | "hint" | "derived">;
    }
  | { ok: false; missing: string[]; originalSha256: string; reason: string };

const ALIASES: Record<string, string[]> = {
  businessProblemTitle: ["business problem title", "title", "problem title"],
  industry: ["industry", "sector", "domain"],
  completeProblemDescription: ["business problem description", "complete problem description", "problem description", "description", "the problem", "problem"],
  operatingEnvironment: ["operating environment", "environment", "where it runs", "deployment environment"],
  requiredSystemCapabilities: ["required system capabilities", "system capabilities", "capabilities", "what it must do"],
  requiredInputsDataSources: ["required inputs/data sources", "inputs/data sources", "data sources", "inputs", "input data"],
  processingDecisionLogic: ["processing/decision logic", "decision logic", "processing logic", "logic", "rules"],
  integrationInterfaceRequirements: ["integration/interface requirements", "integration requirements", "interfaces", "integrations", "api requirements"],
  securityPrivacyAuthorization: ["security/privacy/authorization", "security", "privacy", "authorization", "access control"],
  functionalRequirements: ["functional requirements", "features", "functionality"],
  nonfunctionalRequirements: ["nonfunctional requirements", "non-functional requirements", "performance requirements", "reliability"],
  constraintsProhibitedBehaviors: ["constraints/prohibited behaviors", "constraints", "prohibited", "must not", "limitations"],
  failureHandlingRecovery: ["failure handling/recovery", "failure handling", "error handling", "recovery", "when it fails"],
  requiredOutputsDeliverables: ["required outputs/deliverables", "outputs/deliverables", "deliverables", "outputs", "what we get"],
  verificationAcceptanceCriteria: ["verification/acceptance criteria", "acceptance criteria", "verification", "how we know it works", "success criteria"],
  productionDeploymentRequirements: ["production deployment requirements", "deployment requirements", "deployment", "hosting", "go live"],
  finalEndResult: ["final end result", "end result", "required outcome", "desired outcome", "desired outcomes", "outcome", "goal", "final result"],
};

const KEYWORDS: Record<string, string[]> = {
  operatingEnvironment: ["runs on", "environment", "browser", "android", "ios", "windows", "linux", "cloud", "on-premise", "render", "server"],
  requiredSystemCapabilities: ["must be able to", "capabilit", "system should", "it should", "needs to"],
  requiredInputsDataSources: ["input", "data source", "uploads", "imports", "csv", "database", "records from", "feeds"],
  processingDecisionLogic: ["calculat", "decid", "rule", "logic", "process", "sort", "filter", "match", "score", "approve"],
  integrationInterfaceRequirements: ["integrat", "api", "interface", "connect to", "webhook", "sync with", "export to"],
  securityPrivacyAuthorization: ["secure", "security", "privacy", "authoriz", "permission", "login", "tenant", "access control", "encrypt"],
  functionalRequirements: ["must ", "users can", "feature", "create", "edit", "delete", "search", "view", "manage", "track"],
  nonfunctionalRequirements: ["fast", "performance", "reliable", "available", "scale", "response time", "uptime", "accessible"],
  constraintsProhibitedBehaviors: ["must not", "never", "constraint", "prohibit", "limit", "budget", "no more than", "cannot"],
  failureHandlingRecovery: ["fail", "error", "recover", "retry", "backup", "offline", "when something goes wrong"],
  requiredOutputsDeliverables: ["deliver", "output", "report", "dashboard", "web app", "website", "mobile app", "api service", "download"],
  verificationAcceptanceCriteria: ["accept", "verify", "test", "success when", "done when", "criteria", "prove"],
  productionDeploymentRequirements: ["deploy", "production", "host", "launch", "go live", "render", "publish"],
  finalEndResult: ["end result", "outcome", "goal is", "so that", "result should", "finished product"],
};

const PLACEHOLDER = /^(x+|tbd|todo|n\/?a|none|test|asdf|\.+|-+)$/i;
const sha256 = (v: string) => createHash("sha256").update(v, "utf8").digest("hex");

function sentences(text: string): string[] {
  return text.replace(/\r\n/g, "\n").split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter((s) => s.length > 0);
}

export function extractEngineeringSpecFromText(
  rawText: string,
  hints: { title?: string; industry?: string } = {},
): IntakeExtractionResult {
  const original = typeof rawText === "string" ? rawText : "";
  const originalSha256 = sha256(original);
  if (original.trim().length < 20) {
    return { ok: false, missing: [...ENGINEERING_SPEC_FIELDS], originalSha256, reason: "Problem submission has no substantive content; clarification required." };
  }
  const found: Record<string, string> = {};
  const extraction: Record<string, "heading" | "sentence" | "hint" | "derived"> = {};

  // 1) Explicit headings, if the customer happened to use them.
  const lines = original.replace(/\r\n/g, "\n").split("\n");
  let current: string | null = null;
  for (const line of lines) {
    // Accept both "Heading: value" and standalone headings followed by content.
    // Markdown bullets, hashes, and a trailing colon are presentation only.
    const normalizedLine = line.trim().replace(/^(?:[-*•]+\\s+|#+\\s*)/, "");
    const m = normalizedLine.match(/^(?:\\d+[.)]\\s*)?([^:\\n]{3,80}?)(?:\\s*:\\s*(.*))?$/);
    let matched: string | null = null;
    if (m) {
      const label = m[1].trim().toLowerCase().replace(/[*#]/g, "").replace(/\\s+/g, " ");
      for (const field of ENGINEERING_SPEC_FIELDS) {
        if (ALIASES[field].includes(label)) { matched = field; break; }
      }
    }
    if (matched && m) {
      current = matched;
      const inlineValue = (m[2] ?? "").trim();
      if (inlineValue) {
        found[current] = (found[current] ? found[current] + "\\n" : "") + inlineValue;
        extraction[current] = "heading";
      }
    } else if (current && line.trim()) {
      found[current] = (found[current] ? found[current] + "\\n" : "") + line.trim();
      extraction[current] = "heading";
    }
  }

  const sents = sentences(original);
  // 2) Title / industry / description derivations (content, not invention).
  if (!found.businessProblemTitle) {
    if (hints.title?.trim()) { found.businessProblemTitle = hints.title.trim().slice(0, 160); extraction.businessProblemTitle = "hint"; }
    else if (sents[0]) { found.businessProblemTitle = sents[0].slice(0, 160); extraction.businessProblemTitle = "derived"; }
  }
  if (!found.industry && hints.industry?.trim()) { found.industry = hints.industry.trim(); extraction.industry = "hint"; }
  if (!found.completeProblemDescription) { found.completeProblemDescription = original.trim().slice(0, 12000); extraction.completeProblemDescription = "derived"; }

  // 3) Sentence classification for remaining sections.
  for (const field of ENGINEERING_SPEC_FIELDS) {
    if (found[field]) continue;
    const words = KEYWORDS[field];
    if (!words) continue;
    const hits = sents.filter((s) => words.some((w) => s.toLowerCase().includes(w)));
    if (hits.length) { found[field] = hits.join(" ").slice(0, 12000); extraction[field] = "sentence"; }
  }

  const missing: string[] = [];
  for (const field of ENGINEERING_SPEC_FIELDS) {
    const v = (found[field] ?? "").trim();
    const min = field === "businessProblemTitle" || field === "industry" ? 2 : 10;
    if (v.length < min || PLACEHOLDER.test(v)) missing.push(field);
  }
  if (missing.length) {
    return {
      ok: false, missing, originalSha256,
      reason: `Essential engineering content missing for: ${missing.join(", ")}. Clarification required; requirements will not be invented.`,
    };
  }
  let spec: EnterpriseEngineeringSpec;
  try {
    spec = validateEnterpriseEngineeringSpec(found);
  } catch (e) {
    return { ok: false, missing: [], originalSha256, reason: e instanceof Error ? e.message : "Engineering spec validation failed." };
  }
  return { ok: true, spec, originalSha256, specSha256: sha256(JSON.stringify(spec)), extraction };
}
