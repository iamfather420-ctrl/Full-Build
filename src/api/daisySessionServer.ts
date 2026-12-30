import { randomUUID } from "node:crypto";
import type { IncomingMessage, Server as HttpServer } from "node:http";
import type { Duplex } from "node:stream";
import { DAISY_CUSTOMER_CHAT_INSTRUCTION } from "../brain/DaisyCustomerChatInstruction.js";
import { DAISY_PUBLIC_GUIDE_INSTRUCTION } from "../brain/DaisyPublicGuideInstruction.js";
import { attestGeneratedReply, buildConversationMessages } from "../brain/DaisyConversationProtocol.js";
import { InferenceRouter } from "../inference/InferenceRouter.js";
import { getLocalInferenceRuntime } from "../inference/LocalInferenceRuntime.js";
import { localModelMemoryBlock } from "./DaisyBackendRouter.js";
import { daisyOriginDecision, isAllowedDaisyOrigin } from "./daisyOriginPolicy.js";
import { acceptDaisyWebSocket, rejectUpgrade, type DaisySocket } from "./daisyFirstPartyWebSocket.js";
import { executeDaisySessionAction, type DaisyActionName, type DaisyActionRequest } from "./daisySessionActions.js";
import {
  DAISY_SESSION_PROTOCOL,
  isClientConversationState,
  parsePresenceFrame,
  protocolAccepted,
  type DaisyClientConversationState,
  type DaisyPresenceSnapshot,
} from "./daisySessionProtocol.js";

export type DaisyTurnState = DaisyClientConversationState;

type SessionRecord = {
  sessionId: string;
  tenantId: string | null;
  userId: string | null;
  origin: string;
  scope: "PUBLIC_GUIDE" | "TENANT";
  state: DaisyTurnState;
  clientState: DaisyClientConversationState;
  presence: DaisyPresenceSnapshot | null;
  history: Array<{ role: "user" | "assistant"; content: string }>;
  lastReceipt: Record<string, unknown> | null;
  turnId: string | null;
  abort: AbortController | null;
  socket: DaisySocket | null;
  resumed: boolean;
};

const sessions = new Map<string, SessionRecord>();
const upgradedSockets = new Set<Duplex>();
const inference = new InferenceRouter(getLocalInferenceRuntime());
type InferenceFn = (request: { messages: Array<{ role: "system" | "user" | "assistant"; content: string }>; timeoutMs?: number; maxOutputTokens?: number; signal?: AbortSignal }) => Promise<{ result: { status: string; text?: string; code?: string } }>;
let inferenceOverride: InferenceFn | null = null;

export function setDaisySessionInferenceForTests(fn: InferenceFn | null): void {
  inferenceOverride = fn;
}
const ACTIONS = new Set<DaisyActionName>([
  "submit_problem",
  "check_job",
  "get_receipt",
  "get_artifact",
  "marketplace_lookup",
]);

type TestPrincipal = { tenantId: string; userId: string } | null;
let testPrincipalResolver: ((req: IncomingMessage) => TestPrincipal) | null = null;

export function setDaisySessionPrincipalResolverForTests(
  resolver: ((req: IncomingMessage) => TestPrincipal) | null,
): void {
  testPrincipalResolver = resolver;
}

export function resetDaisySessionsForTests(): void {
  for (const session of sessions.values()) session.abort?.abort();
  sessions.clear();
  for (const socket of upgradedSockets) socket.destroy();
  upgradedSockets.clear();
}

function header(req: IncomingMessage, name: string): string {
  const value = req.headers[name];
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

function parseCookies(req: IncomingMessage): Record<string, string> {
  const raw = header(req, "cookie");
  const out: Record<string, string> = {};
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx < 1) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

async function resolvePrincipal(req: IncomingMessage): Promise<TestPrincipal> {
  if (testPrincipalResolver) return testPrincipalResolver(req);
  const sid = header(req, "authorization").startsWith("Bearer ")
    ? header(req, "authorization").slice(7)
    : parseCookies(req).sid;
  if (!sid) return null;
  try {
    const { getSession } = await import("../../artifacts/api-server/src/lib/auth.js");
    const session = await getSession(sid);
    const userId = session?.user?.id;
    const tenantId = session?.tenant_claims?.tenant_id;
    const claimUser = session?.tenant_claims?.user_id;
    if (!userId || typeof tenantId !== "string" || !tenantId.trim() || claimUser !== userId) return null;
    return { tenantId, userId };
  } catch {
    return null;
  }
}

function sendJson(session: SessionRecord, payload: Record<string, unknown>): void {
  session.socket?.sendJson({ protocol: DAISY_SESSION_PROTOCOL, ...payload });
}

function sendState(session: SessionRecord, state: DaisyTurnState): void {
  session.state = state;
  sendJson(session, { type: "state", sessionId: session.sessionId, turnId: session.turnId, state });
}

async function speakText(session: SessionRecord, text: string, signal: AbortSignal): Promise<void> {
  sendState(session, "RESPONDING");
  try {
    const { synthesizeDaisyCanonicalVoiceChunks } = await import("../../artifacts/api-server/src/lib/daisy-canonical-voice.js");
    const synthesized = await synthesizeDaisyCanonicalVoiceChunks(text);
    for (const chunk of synthesized.chunks) {
      if (signal.aborted) return;
      sendJson(session, {
        type: "audio_chunk",
        sessionId: session.sessionId,
        turnId: session.turnId,
        sequence: chunk.sequence,
        contentType: "audio/wav",
        voiceId: "F4",
        provider: "supertonic-3",
        audioBase64: chunk.audio.toString("base64"),
        fallbackVoice: null,
      });
    }
    if (!signal.aborted) {
      sendJson(session, {
        type: "audio_end",
        sessionId: session.sessionId,
        turnId: session.turnId,
        fallbackVoice: null,
      });
    }
  } catch (error) {
    sendJson(session, {
      type: "voice_unavailable",
      sessionId: session.sessionId,
      turnId: session.turnId,
      code: "DAISY_CANONICAL_VOICE_UNAVAILABLE",
      fallbackVoice: null,
      message: error instanceof Error ? error.message : "DAISY_CANONICAL_VOICE_UNAVAILABLE",
    });
  }
}

async function runPrompt(session: SessionRecord, text: string): Promise<void> {
  const turnId = randomUUID();
  session.turnId = turnId;
  session.abort?.abort();
  const abort = new AbortController();
  session.abort = abort;
  sendState(session, "PROCESSING");
  const memoryBlock = localModelMemoryBlock();
  if (memoryBlock) {
    sendJson(session, {
      type: "error",
      code: memoryBlock.code,
      message: memoryBlock.message,
      turnId,
    });
    sendState(session, "TEMPORARILY_UNAVAILABLE");
    return;
  }
  const instruction = session.scope === "PUBLIC_GUIDE"
    ? DAISY_PUBLIC_GUIDE_INSTRUCTION
    : DAISY_CUSTOMER_CHAT_INSTRUCTION;
  let replyText = "";
  try {
    const messages = buildConversationMessages(instruction, session.history, text);
    const outcome = inferenceOverride
      ? await inferenceOverride({
        messages,
        timeoutMs: 60_000,
        maxOutputTokens: session.scope === "PUBLIC_GUIDE" ? 512 : 2_048,
        signal: abort.signal,
      })
      : await inference.resolveChat({
        messages,
        timeoutMs: 60_000,
        maxOutputTokens: session.scope === "PUBLIC_GUIDE" ? 512 : 2_048,
        signal: abort.signal,
      });
    if (abort.signal.aborted) {
      sendState(session, "LISTENING");
      return;
    }
    if (outcome.result.status !== "OK" || !outcome.result.text) {
      sendJson(session, {
        type: "error",
        code: outcome.result.code ?? "FIRST_PARTY_INFERENCE_BLOCKED",
        message: "First-party Daisy inference is unavailable. No simulated reply was generated.",
        turnId,
      });
      sendState(session, "TEMPORARILY_UNAVAILABLE");
      return;
    }
    const reply = attestGeneratedReply(outcome.result.text);
    replyText = reply.text;
    session.history.push({ role: "user", content: text }, { role: "assistant", content: replyText });
    if (session.history.length > 20) session.history.splice(0, session.history.length - 20);
    sendJson(session, {
      type: "text",
      sessionId: session.sessionId,
      turnId,
      text: replyText,
      scope: session.scope,
      toolExecution: "NOT_PERFORMED",
    });
    await speakText(session, replyText, abort.signal);
  } catch {
    if (!abort.signal.aborted) {
      sendJson(session, {
        type: "error",
        code: "FIRST_PARTY_INFERENCE_FAILED",
        message: "First-party Daisy inference failed. No simulated reply was generated.",
        turnId,
      });
      sendState(session, "ERROR");
    }
  } finally {
    if (session.abort === abort) session.abort = null;
    if (!abort.signal.aborted) {
      sendState(session, "TURN_HANDOFF");
      sendJson(session, { type: "turn_handoff", sessionId: session.sessionId, turnId });
      sendState(session, "WAITING_FOR_USER");
    }
  }
}

async function runAction(session: SessionRecord, request: DaisyActionRequest): Promise<void> {
  if (session.scope !== "TENANT" || !session.tenantId) {
    sendJson(session, {
      type: "error",
      code: "AUTHENTICATED_TENANT_REQUIRED",
      message: "Typed SOLVEX actions require a tenant session.",
    });
    return;
  }
  const turnId = randomUUID();
  session.turnId = turnId;
  sendState(session, "PROCESSING");
  sendJson(session, {
    type: "job_progress",
    sessionId: session.sessionId,
    turnId,
    source: "ACTION_ACCEPTED",
    action: request.action,
    status: "WORKING",
    invented: false,
  });
  const result = await executeDaisySessionAction({
    tenantId: session.tenantId,
    request,
    lastReceipt: session.lastReceipt,
  });
  if (request.action === "submit_problem" && result.receipt && typeof result.receipt === "object") {
    session.lastReceipt = result.receipt as Record<string, unknown>;
    const receipt = session.lastReceipt;
    sendJson(session, {
      type: "job_progress",
      sessionId: session.sessionId,
      turnId,
      source: "CANONICAL_KINETIC_RECEIPT",
      problemId: receipt.problemId ?? null,
      status: receipt.status ?? null,
      paradoxExecution: receipt.paradoxExecution ?? null,
      releaseAuthorized: false,
      invented: false,
    });
  }
  if (request.action === "check_job") {
    sendJson(session, {
      type: "job_progress",
      sessionId: session.sessionId,
      turnId,
      source: result.ok ? "TENANT_SCOPED_SOLUTION_JOB" : "JOB_READ_BLOCKED",
      job: result.job ?? null,
      code: result.code ?? null,
      invented: false,
    });
  }
  sendJson(session, {
    type: "action_result",
    sessionId: session.sessionId,
    turnId,
    result,
  });
  sendState(session, "TURN_HANDOFF");
  sendJson(session, { type: "turn_handoff", sessionId: session.sessionId, turnId });
  sendState(session, "WAITING_FOR_USER");
}

async function handleMessage(session: SessionRecord, raw: string): Promise<void> {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    sendJson(session, { type: "error", code: "INVALID_SESSION_FRAME", message: "Frames must be JSON objects." });
    return;
  }
  if (!protocolAccepted(parsed.protocol)) {
    sendJson(session, { type: "error", code: "UNSUPPORTED_PROTOCOL", message: "This session speaks daisy-session/v1 only." });
    return;
  }
  const type = parsed.type;
  if (type === "client_state") {
    if (!isClientConversationState(parsed.state)) {
      sendJson(session, { type: "error", code: "INVALID_CLIENT_STATE", message: "The client conversation state is not part of daisy-session/v1." });
      return;
    }
    session.clientState = parsed.state;
    sendJson(session, {
      type: "client_state_ack",
      sessionId: session.sessionId,
      state: session.clientState,
      authorizationChanged: false,
    });
    return;
  }
  if (type === "presence") {
    const presence = parsePresenceFrame(parsed);
    if ("error" in presence) {
      sendJson(session, {
        type: "error",
        code: presence.error,
        message: presence.error === "PRESENCE_BIOMETRIC_REJECTED"
          ? "Presence frames may carry only present, trackCount, and confidence. Images and landmarks are rejected."
          : "Presence frames require present, trackCount, and confidence.",
      });
      return;
    }
    session.presence = presence;
    sendJson(session, {
      type: "presence_ack",
      sessionId: session.sessionId,
      present: presence.present,
      trackCount: presence.trackCount,
      confidence: presence.confidence,
      authorizationChanged: false,
    });
    return;
  }
  if (type === "diagnostics") {
    sendJson(session, {
      type: "diagnostics",
      sessionId: session.sessionId,
      scope: session.scope,
      serverState: session.state,
      clientState: session.clientState,
      presence: session.presence,
      speechRecognition: "CLIENT_SIDE_ONLY",
      asr: "NONE",
      presenceAuthorizes: false,
      resumed: session.resumed,
    });
    return;
  }
  if (type === "listen") {
    session.clientState = "LISTENING";
    sendState(session, "LISTENING");
    return;
  }
  if (type === "interrupt") {
    session.abort?.abort();
    session.abort = null;
    sendState(session, "LISTENING");
    sendJson(session, { type: "interrupted", sessionId: session.sessionId, turnId: session.turnId });
    return;
  }
  if (type === "prompt" || type === "turn") {
    const text = typeof parsed.text === "string" ? parsed.text.trim() : "";
    if (!text) {
      sendJson(session, { type: "error", code: "TEXT_REQUIRED", message: "A prompt text field is required." });
      return;
    }
    await runPrompt(session, text);
    return;
  }
  if (type === "action") {
    const action = parsed.action;
    if (typeof action !== "string" || !ACTIONS.has(action as DaisyActionName)) {
      sendJson(session, { type: "error", code: "UNKNOWN_ACTION", message: "The action is not a supported typed SOLVEX intent." });
      return;
    }
    await runAction(session, {
      action: action as DaisyActionName,
      customerConfirmed: parsed.customerConfirmed === true,
      title: typeof parsed.title === "string" ? parsed.title : undefined,
      description: typeof parsed.description === "string" ? parsed.description : undefined,
      category: typeof parsed.category === "string" ? parsed.category : undefined,
      constraints: Array.isArray(parsed.constraints) ? parsed.constraints.filter((item): item is string => typeof item === "string") : undefined,
      jobId: typeof parsed.jobId === "string" ? parsed.jobId : undefined,
      problemId: typeof parsed.problemId === "string" ? parsed.problemId : undefined,
    });
    return;
  }
  sendJson(session, { type: "error", code: "UNKNOWN_FRAME", message: "Unsupported session frame." });
}

export function attachDaisySessionServer(server: HttpServer): void {
  server.on("upgrade", (req, socket, head) => {
    void handleUpgrade(req, socket, head);
  });
}

async function handleUpgrade(req: IncomingMessage, socket: Duplex, _head: Buffer): Promise<void> {
  try {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (url.pathname !== "/api/daisy/session") {
    socket.destroy();
    return;
  }
  const origin = header(req, "origin");
  const fakeReq = {
    get: (name: string) => header(req, name.toLowerCase()),
  } as never;
  if (origin && !isAllowedDaisyOrigin(origin)) {
    rejectUpgrade(socket, 403, "ORIGIN_NOT_ALLOWED");
    return;
  }
  const principal = await resolvePrincipal(req);
  if (daisyOriginDecision(fakeReq, Boolean(principal)) === "reject") {
    rejectUpgrade(socket, 403, "ORIGIN_NOT_ALLOWED");
    return;
  }

  const resumeId = url.searchParams.get("sessionId") ?? "";
  let session = resumeId ? sessions.get(resumeId) ?? null : null;
  if (session) {
    const sameTenant = (session.tenantId ?? null) === (principal?.tenantId ?? null);
    if (!sameTenant) {
      rejectUpgrade(socket, 401, "SESSION_RESUME_REJECTED");
      return;
    }
    session.socket?.close(4000, "replaced");
    session.resumed = true;
  } else {
    session = {
      sessionId: randomUUID(),
      tenantId: principal?.tenantId ?? null,
      userId: principal?.userId ?? null,
      origin,
      scope: principal ? "TENANT" : "PUBLIC_GUIDE",
      state: "IDLE",
      clientState: "IDLE",
      presence: null,
      history: [],
      lastReceipt: null,
      turnId: null,
      abort: null,
      socket: null,
      resumed: false,
    };
    sessions.set(session.sessionId, session);
  }

  upgradedSockets.add(socket);
  socket.on("close", () => upgradedSockets.delete(socket));
  const ws = acceptDaisyWebSocket(req, socket);
  if (!ws) return;
  session.socket = ws;
  session.tenantId = principal?.tenantId ?? session.tenantId;
  session.userId = principal?.userId ?? session.userId;
  session.scope = session.tenantId ? "TENANT" : "PUBLIC_GUIDE";
  ws.sendJson({
    protocol: DAISY_SESSION_PROTOCOL,
    type: "session",
    sessionId: session.sessionId,
    state: session.state,
    scope: session.scope,
    speechRecognition: "CLIENT_SIDE_ONLY",
    asr: "NONE",
    presenceAuthorizes: false,
    resumed: session.resumed,
  });
  ws.onMessage((text) => {
    void handleMessage(session!, text);
  });
  ws.onClose(() => {
    if (session && session.socket === ws) session.socket = null;
  });
  } catch {
    rejectUpgrade(socket, 503, "DAISY_SESSION_UNAVAILABLE");
  }
}
