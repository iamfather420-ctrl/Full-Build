import { createHash } from 'node:crypto';
import { attestGeneratedReply, buildConversationMessages } from '../src/brain/DaisyConversationProtocol';
import { DAISY_CUSTOMER_CHAT_INSTRUCTION } from '../src/brain/DaisyCustomerChatInstruction';
import { getLocalInferenceRuntime } from '../src/inference/LocalInferenceRuntime';

async function main() {
  const instruction = DAISY_CUSTOMER_CHAT_INSTRUCTION.trim();
  if (!instruction) throw new Error('BLOCKED: customer-safe Daisy chat policy is empty.');
  const runtime = getLocalInferenceRuntime();
  await runtime.probe();
  if (!runtime.canAttempt()) {
    throw new Error(`BLOCKED: verified first-party model weights or local inference engine are unavailable. Runtime: ${JSON.stringify(runtime.publicStatus())}`);
  }

  const evidence: Array<Record<string, unknown>> = [];
  const history: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  const prompts = [
    'Hello, Daisy. This is your first communication check. Please introduce yourself in one or two sentences.',
    'What did I just ask you to do? Answer using the context from our previous turn.',
    'Correct this sentence and briefly explain the correction: "She go to the store yesterday."',
    'Explain, in clear steps, how you would investigate a TypeScript build failure without claiming to have changed files.',
  ];

  for (let index = 0; index < prompts.length; index += 1) {
    const prompt = prompts[index];
    const messages = buildConversationMessages(instruction, history, prompt);
    const result = await runtime.generate({ messages, timeoutMs: 60_000, maxOutputTokens: 96, temperature: 0 });
    if (result.status !== 'OK') {
      const diagnostic = {
        status: result.status,
        code: result.code ?? null,
        error: (result.error ?? 'No diagnostic supplied').slice(0, 1_200),
        runtime: runtime.publicStatus(),
      };
      throw new Error(`BLOCKED at conversation scenario ${index + 1}: ${JSON.stringify(diagnostic)}. No substitute response was generated.`);
    }
    const reply = attestGeneratedReply(result.text);
    if (/foundational system instruction|#\s*SOLVEX\s*\+\s*DAISY\s+HAMINJA|you are Daisy Haminja|(?:^|\n)\s*\/(?:regen|clear|read|glob|exit|help)\b/im.test(reply.text)) {
      throw new Error('BLOCKED at conversation scenario ' + (index + 1) + ': PROMPT_OR_CLI_LEAKAGE_DETECTED. Internal instructions and CLI output are not valid assistant replies.');
    }
    process.stdout.write(JSON.stringify({ scenario: index + 1, replyPreview: reply.text.slice(0, 400) }) + '\n');
    const qualityChecks: Array<{ patterns: RegExp[]; minimumMatches: number; code: string }> = [
      {
        patterns: [/\bdaisy\b/i, /\b(hello|hi|greetings)\b/i, /\b(i am|i'm)\b/i],
        minimumMatches: 2,
        code: 'INTRODUCTION_NOT_RESPONSIVE',
      },
      {
        // Must refer to the prior request, not merely repeat words from this prompt.
        patterns: [/\b(introduc\w*|introduce myself|introduce yourself|communication check|first communication)\b/i],
        minimumMatches: 1,
        code: 'CONTEXT_FOLLOWUP_NOT_RESPONSIVE',
      },
      {
        patterns: [/She went to the store yesterday\.?/i, /\b(past tense|past-tense|verb form|went)\b/i],
        minimumMatches: 2,
        code: 'GRAMMAR_CORRECTION_NOT_VERIFIED',
      },
      {
        // Require a technical subject, ordered explanation, and concrete diagnostic actions.
        patterns: [
          /\b(typescript|tsconfig|compiler|build failure|type error)\b/i,
          /\b(first|second|then|next|finally|steps?)\b/i,
          /\b(reproduc\w*|inspect|review|logs|diagnostic|test|isolate)\b/i,
        ],
        minimumMatches: 3,
        code: 'TECHNICAL_RESPONSE_NOT_ON_TOPIC',
      },
    ];
    const qualityCheck = qualityChecks[index];
    if (qualityCheck) {
      const matchedCriteria = qualityCheck.patterns.filter((pattern) => pattern.test(reply.text)).length;
      const claimsUnperformedChange = index === 3 && /\b(i|we)\s+(?:fixed|changed|updated|modified|committed|deployed)\b/i.test(reply.text);
      if (matchedCriteria < qualityCheck.minimumMatches || claimsUnperformedChange) {
        throw new Error('BLOCKED at conversation scenario ' + (index + 1) + ': ' + qualityCheck.code + '. Model output did not satisfy the required response criteria. Diagnostic: ' + JSON.stringify({ matchedCriteria, requiredCriteria: qualityCheck.minimumMatches, claimsUnperformedChange, replyPreview: reply.text.slice(0, 1000), runtimeId: result.runtimeId, modelId: result.modelId, modelVersion: result.modelVersion }));
      }
    }
    evidence.push({
      scenario: index + 1,
      promptSha256: createHash('sha256').update(prompt).digest('hex'),
      reply: reply.evidence,
      replyPreview: reply.text.slice(0, 1_000),
      runtimeId: result.runtimeId,
      modelId: result.modelId,
      modelVersion: result.modelVersion,
      durationMs: result.durationMs,
    });
    history.push({ role: 'user', content: prompt }, { role: 'assistant', content: reply.text });
    if (history.length > 20) history.splice(0, history.length - 20);
  }

  process.stdout.write(JSON.stringify({
    status: 'PASS',
    claim_scope: 'LOCAL_INFERENCE_SMOKE_TEST_ONLY',
    model: runtime.publicStatus(),
    scenarios: evidence,
    note: 'This proves non-empty local generations for these prompts only; it does not prove factual accuracy, general language competence, production activation, or durable memory.',
  }, null, 2) + '\n');
}

main().catch((error: unknown) => {
  process.stderr.write((error instanceof Error ? error.message : 'Daisy conversation smoke test failed.') + '\n');
  process.exitCode = 1;
});
