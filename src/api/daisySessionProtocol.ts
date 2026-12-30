export const DAISY_SESSION_PROTOCOL = "daisy-session/v1";

export const DAISY_CLIENT_CONVERSATION_STATES = [
  "DISABLED",
  "PERMISSION_REQUIRED",
  "IDLE",
  "PRESENCE_DETECTED",
  "ATTENTION_DETECTED",
  "SPEECH_INTENT_DETECTED",
  "LISTENING",
  "PROCESSING",
  "RESPONDING",
  "TURN_HANDOFF",
  "WAITING_FOR_USER",
  "TEMPORARILY_UNAVAILABLE",
  "ERROR",
] as const;

export type DaisyClientConversationState = typeof DAISY_CLIENT_CONVERSATION_STATES[number];

export type DaisyPresenceSnapshot = {
  present: boolean;
  trackCount: number;
  confidence: number;
};

const CLIENT_STATES = new Set<string>(DAISY_CLIENT_CONVERSATION_STATES);

const FORBIDDEN_PRESENCE_KEYS = [
  "image",
  "frame",
  "jpeg",
  "png",
  "webp",
  "landmarks",
  "landmark",
  "face",
  "embedding",
  "biometric",
  "identity",
  "name",
  "pixels",
  "video",
  "audio",
];

export function protocolAccepted(value: unknown): boolean {
  return value === undefined || value === DAISY_SESSION_PROTOCOL;
}

export function isClientConversationState(value: unknown): value is DaisyClientConversationState {
  return typeof value === "string" && CLIENT_STATES.has(value);
}

export function parsePresenceFrame(frame: Record<string, unknown>): DaisyPresenceSnapshot | { error: string } {
  for (const key of Object.keys(frame)) {
    if (FORBIDDEN_PRESENCE_KEYS.includes(key.toLowerCase())) {
      return { error: "PRESENCE_BIOMETRIC_REJECTED" };
    }
  }
  if (typeof frame.present !== "boolean") return { error: "INVALID_PRESENCE_FRAME" };
  const trackCount = frame.trackCount;
  const confidence = frame.confidence;
  if (!Number.isInteger(trackCount) || (trackCount as number) < 0 || (trackCount as number) > 16) {
    return { error: "INVALID_PRESENCE_FRAME" };
  }
  if (typeof confidence !== "number" || !Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
    return { error: "INVALID_PRESENCE_FRAME" };
  }
  return {
    present: frame.present,
    trackCount: trackCount as number,
    confidence,
  };
}

export function mapLegacyServerState(state: string): DaisyClientConversationState {
  switch (state) {
    case "listening":
    case "LISTENING":
      return "LISTENING";
    case "thinking":
    case "working":
    case "PROCESSING":
      return "PROCESSING";
    case "speaking":
    case "RESPONDING":
      return "RESPONDING";
    case "idle":
    case "IDLE":
      return "IDLE";
    default:
      return isClientConversationState(state) ? state : "IDLE";
  }
}
