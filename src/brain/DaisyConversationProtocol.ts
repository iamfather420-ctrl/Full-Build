import { createHash } from 'node:crypto';
import type { InferenceMessage } from '../inference/InferenceRuntime';

export const DAISY_CONVERSATION_PROTOCOL = 'daisy-conversation/v1';

const INTERNAL_OUTPUT_PATTERNS = [
  /(?:^|\n)\s*\/(?:regen|clear|read|glob|exit|help)\b/im,
  /(?:^|\n)\s*available commands:?/im,
  /(?:^|\n)\s*(?:User|Assistant):/im,
  /using custom system prompt/i,
  /foundational system instruction/i,
  /#\s*SOLVEX\s*\+\s*DAISY\s+HAMINJA/i,
  /you are Daisy Haminja, the unified intelligence and operating-system layer of SOLVEX/i,
  /\bI(?:['’]m| am) not a lawyer\b[\s\S]{0,80}\bbut\b[\s\S]{0,40}\bI(?:['’]m| am) a lawyer\b/i,
] as const;

function rejectLowQualityLoop(text: string): void {
  const sentences = (text.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [])
    .map((sentence) => sentence.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim())
    .filter((sentence) => sentence.length >= 18);
  const counts = new Map<string, number>();
  for (const sentence of sentences) {
    const count = (counts.get(sentence) ?? 0) + 1;
    counts.set(sentence, count);
    if (count >= 3) throw new Error('MODEL_REPLY_REPETITIVE_LOOP');
  }
}

export interface ConversationTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface ReplyEvidence {
  protocol: typeof DAISY_CONVERSATION_PROTOCOL;
  sha256: string;
  characterCount: number;
  sentenceCount: number;
}

/**
 * Builds a single-turn inference request from the canonical instruction and
 * caller-supplied conversation history. History is context, never authority:
 * the system instruction is always first and cannot be overridden by callers.
 */
export function buildConversationMessages(
  instruction: string,
  history: readonly ConversationTurn[],
  prompt: string,
): InferenceMessage[] {
  if (!instruction.trim()) throw new Error('CANONICAL_INSTRUCTION_REQUIRED');
  if (!prompt.trim()) throw new Error('USER_PROMPT_REQUIRED');
  if (history.length > 20) throw new Error('CONVERSATION_HISTORY_LIMIT_EXCEEDED');

  const messages: InferenceMessage[] = [{ role: 'system', content: instruction }];
  for (const turn of history) {
    if (!turn || !['user', 'assistant'].includes(turn.role) ||
        typeof turn.content !== 'string' || !turn.content.trim() ||
        turn.content.length > 8_000) {
      throw new Error('INVALID_CONVERSATION_TURN');
    }
    messages.push({ role: turn.role, content: turn.content });
  }
  messages.push({ role: 'user', content: prompt });
  return messages;
}

/**
 * Attests only the bytes returned by local inference. It does not claim that
 * grammar, factuality, reasoning, or model identity have been independently
 * verified. Those require separate evaluation evidence.
 */
export function attestGeneratedReply(value: unknown): { text: string; evidence: ReplyEvidence } {
  if (typeof value !== 'string') throw new Error('MODEL_REPLY_NOT_TEXT');
  const text = value.trim();
  if (!text || text.length > 32_000 || /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(text)) {
    throw new Error('MODEL_REPLY_INVALID');
  }
  const internalOutputRule = INTERNAL_OUTPUT_PATTERNS.findIndex((pattern) => pattern.test(text));
  if (internalOutputRule >= 0) {
    // Report only the rule number: never emit model output or private prompt text to CI logs.
    throw new Error(`MODEL_REPLY_CONTAINS_INTERNAL_PROMPT_OR_CLI_OUTPUT:RULE_${internalOutputRule + 1}`);
  }
  rejectLowQualityLoop(text);
  const sentenceCount = (text.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [])
    .map((sentence) => sentence.trim())
    .filter(Boolean).length;
  return {
    text,
    evidence: {
      protocol: DAISY_CONVERSATION_PROTOCOL,
      sha256: createHash('sha256').update(text, 'utf8').digest('hex'),
      characterCount: text.length,
      sentenceCount,
    },
  };
}
