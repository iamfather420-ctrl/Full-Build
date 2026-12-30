import { createHash } from "node:crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import daisyBackendRouter from "./DaisyBackendRouter.js";
import { applyDaisyCors, daisyOriginDecision, daisyRequestOrigin } from "./daisyOriginPolicy.js";
import { InferenceRouter } from "../inference/InferenceRouter.js";
import { getLocalInferenceRuntime } from "../inference/LocalInferenceRuntime.js";
import { attestGeneratedReply, buildConversationMessages } from "../brain/DaisyConversationProtocol.js";
import { DAISY_PUBLIC_GUIDE_INSTRUCTION } from "../brain/DaisyPublicGuideInstruction.js";
import { localModelMemoryBlock } from "./DaisyBackendRouter.js";

const router = Router();
const inference = new InferenceRouter(getLocalInferenceRuntime());

const PUBLIC_WINDOW_MS = 60_000;
const PUBLIC_MAX_REQUESTS = 12;
const PUBLIC_MAX_CLIENTS = 4_000;
const publicHits = new Map<string, { startedAt: number; count: number }>();

const ChatBodySchema = z.object({
  prompt: z.string().trim().min(1).max(8_000),
  history: z.array(z.object({
    role: z.enum(["user", "assistant"]),
    content: z.string().max(8_000),
  }).strict()).max(20).default([]),
}).strict().superRefine((body, context) => {
  const total = body.prompt.length + body.history.reduce((sum, item) => sum + item.content.length, 0);
  if (total > 20_000) context.addIssue({ code: "custom", message: "Combined chat input exceeds 20,000 characters." });
});

type TenantRequest = Request & {
  user?: { id?: string };
  tenantClaims?: Record<string, unknown>;
  tenantToken?: string;
  isAuthenticated?: () => boolean;
};

export function resetDaisyKineticPublicStateForTests(): void {
  publicHits.clear();
}

export function authenticatedDaisyTenant(req: Request): { tenantId: string; userId: string } | null {
  const request = req as TenantRequest;
  const claims = request.tenantClaims;
  const userId = request.user?.id;
  const tenantId = claims?.tenant_id;
  if (!request.isAuthenticated?.() || !userId || claims?.user_id !== userId ||
      typeof tenantId !== "string" || !tenantId.trim() || !request.tenantToken) {
    return null;
  }
  return { tenantId, userId };
}

function blocked(res: Response, status: number, code: string, message: string) {
  res.setHeader("Cache-Control", "no-store");
  return res.status(status).json({ success: false, status: "BLOCKED", code, message });
}

function clientKey(req: Request): string {
  const forwarded = req.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || req.ip || "unknown";
}

function allowPublicRequest(req: Request): boolean {
  const now = Date.now();
  for (const [key, bucket] of publicHits) {
    if (now - bucket.startedAt >= PUBLIC_WINDOW_MS) publicHits.delete(key);
  }
  if (!publicHits.has(clientKey(req)) && publicHits.size >= PUBLIC_MAX_CLIENTS) return false;
  const bucket = publicHits.get(clientKey(req));
  if (!bucket || now - bucket.startedAt >= PUBLIC_WINDOW_MS) {
    publicHits.set(clientKey(req), { startedAt: now, count: 1 });
    return true;
  }
  if (bucket.count >= PUBLIC_MAX_REQUESTS) return false;
  bucket.count += 1;
  return true;
}

function isPublicGuidePath(req: Request): boolean {
  if (req.method === "GET" && (req.path === "/guide" || req.path === "/guide/")) return true;
  if (req.method === "POST" && (req.path === "/chat" || req.path === "/chat/")) return true;
  return false;
}

router.use((req, res, next) => {
  applyDaisyCors(req, res);
  if (req.method === "OPTIONS") {
    res.setHeader("Cache-Control", "no-store");
    if (daisyOriginDecision(req, Boolean(authenticatedDaisyTenant(req))) === "reject") {
      return blocked(res, 403, "ORIGIN_NOT_ALLOWED", "This origin is not allowed to call Daisy.");
    }
    return res.status(204).end();
  }
  next();
});

router.use((req, res, next) => {
  const tenant = authenticatedDaisyTenant(req);
  if (daisyOriginDecision(req, Boolean(tenant)) === "reject") {
    return blocked(res, 403, "ORIGIN_NOT_ALLOWED", "This origin is not allowed to call Daisy.");
  }
  next();
});

router.get("/guide", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (!allowPublicRequest(req)) {
    return blocked(res, 429, "PUBLIC_GUIDE_RATE_LIMITED", "The public Daisy guide rate limit was reached.");
  }
  const instruction = DAISY_PUBLIC_GUIDE_INSTRUCTION.trim();
  return res.status(200).json({
    success: true,
    status: "OK",
    scope: "PUBLIC_GUIDE",
    informationClass: "INFORMATION_NOT_EVIDENCE",
    toolExecution: "NOT_PERFORMED",
    tenantData: null,
    problemSubmission: "SIGN_IN_REQUIRED",
    guide: {
      product: "SOLVEX",
      identity: "SOLVEX is the Infinite Space Solution Engine. Daisy Haminja is the customer-facing guide.",
      publicSurface: "https://uarefake.com",
      operationalSurface: "https://uarefake.space",
      stages: 21,
      gates: 46,
      nodes: 54,
      paradoxes: { total: 120, dfrl: 88, dh: 32 },
      signInRequiredFor: ["problem submission", "job status", "receipts", "artifacts", "tenant records"],
    },
    instructionSha256: createHash("sha256").update(instruction, "utf8").digest("hex"),
    origin: daisyRequestOrigin(req) || null,
  });
});

async function handlePublicChat(req: Request, res: Response) {
  if (!allowPublicRequest(req)) {
    return blocked(res, 429, "PUBLIC_GUIDE_RATE_LIMITED", "The public Daisy guide rate limit was reached.");
  }
  const parsed = ChatBodySchema.safeParse(req.body);
  if (!parsed.success) {
    return blocked(res, 400, "INVALID_CHAT_REQUEST", "The chat request is invalid or exceeds the allowed size.");
  }
  const memoryBlock = localModelMemoryBlock();
  if (memoryBlock) {
    return blocked(res, 503, memoryBlock.code, memoryBlock.message);
  }
  const instruction = DAISY_PUBLIC_GUIDE_INSTRUCTION.trim();
  let messages;
  try {
    messages = buildConversationMessages(instruction, parsed.data.history, parsed.data.prompt);
  } catch {
    return blocked(res, 400, "INVALID_CONVERSATION_CONTEXT", "The conversation context is invalid. No inference request was made.");
  }
  try {
    const outcome = await inference.resolveChat({ messages, timeoutMs: 60_000, maxOutputTokens: 512 });
    res.setHeader("Cache-Control", "no-store");
    if (outcome.result.status !== "OK") {
      return res.status(503).json({
        success: false,
        status: "MODEL_UNAVAILABLE",
        code: outcome.result.code ?? "FIRST_PARTY_INFERENCE_BLOCKED",
        message: "First-party Daisy inference is unavailable. No simulated reply was generated.",
        scope: "PUBLIC_GUIDE",
        toolExecution: "NOT_PERFORMED",
      });
    }
    let reply;
    try {
      reply = attestGeneratedReply(outcome.result.text);
    } catch {
      return blocked(res, 503, "INVALID_MODEL_COMPLETION", "The local model returned an invalid completion. No reply was delivered.");
    }
    return res.json({
      success: true,
      status: "OK",
      scope: "PUBLIC_GUIDE",
      text: reply.text,
      replyEvidence: reply.evidence,
      toolExecution: "NOT_PERFORMED",
      tenantData: null,
      runtime: {
        source: outcome.source,
        runtimeId: outcome.result.runtimeId,
        modelId: outcome.result.modelId,
        modelVersion: outcome.result.modelVersion,
        durationMs: outcome.result.durationMs,
      },
    });
  } catch {
    return blocked(res, 503, "FIRST_PARTY_INFERENCE_FAILED", "First-party Daisy inference failed. No simulated reply was generated.");
  }
}

router.use((req: Request, res: Response, next: NextFunction) => {
  const tenant = authenticatedDaisyTenant(req);
  if (tenant) return next();
  if (req.method === "POST" && (req.path === "/chat" || req.path === "/chat/")) {
    void handlePublicChat(req, res);
    return;
  }
  if (isPublicGuidePath(req)) return next();
  if (req.path.startsWith("/problems") || req.path.startsWith("/os") || req.path.startsWith("/discovery") || req.path === "/status") {
    return blocked(res, 401, "AUTHENTICATED_TENANT_REQUIRED", "An authenticated SolveX tenant session is required.");
  }
  return blocked(res, 401, "AUTHENTICATED_TENANT_REQUIRED", "An authenticated SolveX tenant session is required.");
});

router.use(daisyBackendRouter);

export default router;
