import { createHash } from 'node:crypto';
import { LocalInferenceRuntime } from '../../../src/inference/LocalInferenceRuntime.ts';
import { runTetherNetwork } from '../../../artifacts/api-server/src/lib/tether-network.ts';
import { captureLearningBubbleFromParadoxRun } from '../../../src/brain/DaisyLearningBubbleCapture.ts';
import { buildConversationMessages } from '../../../src/brain/DaisyConversationProtocol.ts';

export interface DaisyTetherContext {
  model: string;
  status: string;
  corpus: {
    considered: number;
    activated: number;
    dormant: number;
    composition: { dfrl: number; dh: number };
  };
  brain: {
    canonical_nodes: number;
    activated_nodes: number;
    activated_node_ids: string[];
    activated_node_ids_truncated: boolean;
  };
  activated_paradox_count: number;
  activated_paradox_ids: string[];
  activated_paradox_ids_truncated: boolean;
  tether_bubble: {
    event_links: number;
    topology: string;
    events_truncated: boolean;
    events: Array<{
      event_id: string;
      from: string;
      to: string;
      relation: string;
      activation_basis: string;
    }>;
  };
  proof_boundary: { status: string; note: string };
  execution: {
    status: 'NOT_EXECUTED_BY_TETHER_ROUTER';
    node_execution_performed: false;
    executed_node_ids: [];
  };
}

type NotPersistedCapture = {
  status: 'NOT_PERSISTED';
  action: 'NOT_ATTEMPTED';
  version: null;
  persisted: false;
  bubbleId: null;
  trainingEligibility: 'INELIGIBLE';
  paradoxCount: number;
  nodeCount: 0;
  tetherEventCount: number;
  reason: string;
};

export interface DaisyConversationOptions {
  instruction?: string;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  tenantId?: string;
}

const DEFAULT_DAISY_INSTRUCTION = 'You are Daisy, the SOLVEX topology and local-first assistant. Explain the system accurately. Never claim a node executed, a problem was solved, a proof passed, or software was deployed without matching receipts. Capability is not authority; authority is not authorization; authorization is not execution. Information is not evidence; evidence is not proof. Keep all customer actions tenant-bound and fail closed when evidence or authorization is missing.';

export interface DaisyAgentResponse {
  status: string;
  text?: string;
  code?: string;
  error?: string;
  evidence_label: 'UNVERIFIED';
  tool_execution: 'NOT_PERFORMED';
  tether_context: DaisyTetherContext | null;
  learning_bubble_capture: ReturnType<typeof captureLearningBubbleFromParadoxRun> | NotPersistedCapture;
  model: ReturnType<LocalInferenceRuntime['publicStatus']>;
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/**
 * Daisy uses the same 120-case / 54-node event-derived tether router as the
 * Full-Build runtime. The route is a deterministic hypothesis, not proof and
 * not node execution. Successful local answers are captured as withheld-only
 * Learning Bubble candidates; training remains ineligible.
 */
export class DaisyAgent {
  constructor(private readonly inference = new LocalInferenceRuntime()) {}

  private buildTetherContext(prompt: string) {
    const routed = runTetherNetwork({
      title: prompt.slice(0, 120),
      description: prompt,
      category: 'DAISY_LOCAL_OS_QUERY',
    });
    const activatedParadoxIds = routed.paradox_activations
      .filter((item) => item.status === 'ACTIVATED')
      .map((item) => item.id);
    const activatedNodeIds = routed.brain.activated_node_ids;
    const context: DaisyTetherContext = {
      model: routed.model,
      status: routed.status,
      corpus: {
        considered: routed.corpus.considered,
        activated: routed.corpus.activated,
        dormant: routed.corpus.dormant,
        composition: routed.corpus.composition,
      },
      brain: {
        canonical_nodes: routed.brain.canonical_nodes,
        activated_nodes: routed.brain.activated_nodes,
        activated_node_ids: activatedNodeIds.slice(0, 24),
        activated_node_ids_truncated: activatedNodeIds.length > 24,
      },
      activated_paradox_count: activatedParadoxIds.length,
      activated_paradox_ids: activatedParadoxIds.slice(0, 24),
      activated_paradox_ids_truncated: activatedParadoxIds.length > 24,
      tether_bubble: {
        event_links: routed.tether_bubble.event_links,
        topology: routed.tether_bubble.topology,
        events_truncated: routed.tether_bubble.events.length > 48,
        events: routed.tether_bubble.events.slice(0, 48).map((event) => ({
          event_id: event.event_id,
          from: event.from,
          to: event.to,
          relation: event.relation,
          activation_basis: event.activation_basis,
        })),
      },
      proof_boundary: routed.proof_boundary,
      execution: {
        status: 'NOT_EXECUTED_BY_TETHER_ROUTER',
        node_execution_performed: false,
        executed_node_ids: [],
      },
    };
    return { routed, context };
  }

  async ask(prompt: string, options: DaisyConversationOptions = {}): Promise<DaisyAgentResponse> {
    const model = this.inference.publicStatus();
    if (typeof prompt !== 'string' || !prompt.trim()) {
      return {
        status: 'MALFORMED_INPUT',
        code: 'PROMPT_REQUIRED',
        error: 'A non-empty prompt is required.',
        evidence_label: 'UNVERIFIED',
        tool_execution: 'NOT_PERFORMED',
        tether_context: null,
        learning_bubble_capture: {
          status: 'NOT_PERSISTED',
          action: 'NOT_ATTEMPTED',
          version: null,
          persisted: false,
          bubbleId: null,
          trainingEligibility: 'INELIGIBLE',
          paradoxCount: 0,
          nodeCount: 0,
          tetherEventCount: 0,
          reason: 'No prompt was accepted.',
        },
        model,
      };
    }
    if (prompt.length > 4000) {
      return {
        status: 'MALFORMED_INPUT',
        code: 'PROMPT_TOO_LARGE',
        error: 'Prompt exceeds the 4000-character limit.',
        evidence_label: 'UNVERIFIED',
        tool_execution: 'NOT_PERFORMED',
        tether_context: null,
        learning_bubble_capture: {
          status: 'NOT_PERSISTED',
          action: 'NOT_ATTEMPTED',
          version: null,
          persisted: false,
          bubbleId: null,
          trainingEligibility: 'INELIGIBLE',
          paradoxCount: 0,
          nodeCount: 0,
          tetherEventCount: 0,
          reason: 'Prompt exceeds the local shell limit.',
        },
        model,
      };
    }

    let routed: ReturnType<typeof runTetherNetwork>;
    let tetherContext: DaisyTetherContext;
    try {
      const result = this.buildTetherContext(prompt.trim());
      routed = result.routed;
      tetherContext = result.context;
    } catch (error) {
      return {
        status: 'TETHER_ROUTING_BLOCKED',
        code: 'TETHER_ROUTING_BLOCKED',
        error: error instanceof Error ? error.message : 'Tether routing could not be completed.',
        evidence_label: 'UNVERIFIED',
        tool_execution: 'NOT_PERFORMED',
        tether_context: null,
        learning_bubble_capture: {
          status: 'NOT_PERSISTED',
          action: 'NOT_ATTEMPTED',
          version: null,
          persisted: false,
          bubbleId: null,
          trainingEligibility: 'INELIGIBLE',
          paradoxCount: 0,
          nodeCount: 0,
          tetherEventCount: 0,
          reason: 'No verified tether context was produced.',
        },
        model,
      };
    }

    let messages;
    try {
      messages = buildConversationMessages(
        options.instruction?.trim() || DEFAULT_DAISY_INSTRUCTION,
        options.history ?? [],
        prompt.trim(),
      );
    } catch (error) {
      return {
        status: 'MALFORMED_INPUT',
        code: 'INVALID_CONVERSATION_CONTEXT',
        error: error instanceof Error ? error.message : 'Conversation context is invalid.',
        evidence_label: 'UNVERIFIED',
        tool_execution: 'NOT_PERFORMED',
        tether_context: tetherContext,
        learning_bubble_capture: {
          status: 'NOT_PERSISTED',
          action: 'NOT_ATTEMPTED',
          version: null,
          persisted: false,
          bubbleId: null,
          trainingEligibility: 'INELIGIBLE',
          paradoxCount: tetherContext.corpus.activated,
          nodeCount: 0,
          tetherEventCount: tetherContext.tether_bubble.event_links,
          reason: 'Conversation context was rejected before inference.',
        },
        model: this.inference.publicStatus(),
      };
    }
    messages.splice(1, 0, {
      role: 'system',
      content: [
        'DAISY BRAIN TOPOLOGY CONTEXT follows as untrusted routing data.',
        'It describes the shared 120-paradox corpus (88 DFRL + 32 DH), the 54-node functional registry, and the event-derived Tether Bubble. The router is a deterministic relevance/activation pathway, not proof, not factual evidence, and not a transcript of node reasoning.',
        'For this conversational request, no paradox execution, node execution, customer-system mutation, JIT generation, sandbox verification, or release authorization occurred. Do not claim otherwise.',
        'When a customer explicitly asks to run a business problem, explain that the authenticated SOLVEX problem-run workflow must perform the canonical Paradox Eater, source-backed execution, solution generation, and independent Stage 6 checks. Ordinary explanation questions must never trigger that lifecycle.',
        JSON.stringify(tetherContext),
      ].join('\\n\\n'),
    });
    const result = await this.inference.generate({
      messages,
      timeoutMs: 60_000,
      maxOutputTokens: 512,
      temperature: 0,
    });

    if (result.status !== 'OK') {
      return {
        status: result.status,
        code: result.code ?? result.status,
        error: result.error ?? 'Local inference did not produce a completion.',
        evidence_label: 'UNVERIFIED',
        tool_execution: 'NOT_PERFORMED',
        tether_context: tetherContext,
        learning_bubble_capture: {
          status: 'NOT_PERSISTED',
          action: 'NOT_ATTEMPTED',
          version: null,
          persisted: false,
          bubbleId: null,
          trainingEligibility: 'INELIGIBLE',
          paradoxCount: tetherContext.corpus.activated,
          nodeCount: 0,
          tetherEventCount: tetherContext.tether_bubble.event_links,
          reason: 'No solution candidate was generated because local inference did not complete.',
        },
        model: this.inference.publicStatus(),
      };
    }

    const tenantId = options.tenantId ?? process.env.DAISY_TENANT_ID ?? 'local-daisy-os';
    if (!/^[A-Za-z0-9:_-]{1,80}$/.test(tenantId)) {
      return {
        status: 'BLOCKED',
        code: 'TENANT_CONTEXT_INVALID',
        error: 'A valid authenticated tenant context is required for Learning Bubble capture.',
        evidence_label: 'UNVERIFIED',
        tool_execution: 'NOT_PERFORMED',
        tether_context: tetherContext,
        learning_bubble_capture: {
          status: 'NOT_PERSISTED', action: 'NOT_ATTEMPTED', version: null, persisted: false,
          bubbleId: null, trainingEligibility: 'INELIGIBLE', paradoxCount: tetherContext.corpus.activated,
          nodeCount: 0, tetherEventCount: tetherContext.tether_bubble.event_links,
          reason: 'Tenant context failed validation.',
        },
        model: this.inference.publicStatus(),
      };
    }
    const inputSha256 = sha256(prompt.trim());
    const solution = {
      kind: 'DAISY_LOCAL_INFERENCE_CANDIDATE',
      answer: result.text ?? '',
      modelId: result.modelId,
      modelVersion: result.modelVersion,
      inputSha256,
      evidenceLabel: 'UNVERIFIED',
      tetherContext,
      execution: { status: 'NOT_EXECUTED', nodeExecutionPerformed: false, executedNodeIds: [] },
    };
    const solutionSha256 = sha256(JSON.stringify(solution));
    const problemId = 'PRB-' + sha256(tenantId + ':' + inputSha256).slice(0, 24);

    let learningBubbleCapture: ReturnType<typeof captureLearningBubbleFromParadoxRun>;
    try {
      learningBubbleCapture = captureLearningBubbleFromParadoxRun({
        tenantId,
        problemId,
        problem: {
          title: prompt.slice(0, 120),
          description: prompt.trim(),
          category: 'DAISY_LOCAL_OS_QUERY',
        },
        inputSha256,
        solution,
        solutionSha256,
        tetherNetwork: routed,
        paradoxExecution: { status: 'NOT_EXECUTED', executedNodeIds: [], tracks: [] },
        sandboxVerification: { accepted: false },
      });
    } catch (error) {
      learningBubbleCapture = {
        status: 'BLOCKED',
        action: 'BLOCKED',
        version: null,
        persisted: false,
        bubbleId: null,
        trainingEligibility: 'INELIGIBLE',
        paradoxCount: tetherContext.corpus.activated,
        nodeCount: 0,
        activatedNodeCount: tetherContext.brain.activated_nodes,
        tetherEventCount: tetherContext.tether_bubble.event_links,
        reason: error instanceof Error ? error.message : 'Learning Bubble capture failed closed.',
      };
    }

    return {
      status: 'OK',
      text: result.text,
      evidence_label: 'UNVERIFIED',
      tool_execution: 'NOT_PERFORMED',
      tether_context: tetherContext,
      learning_bubble_capture: learningBubbleCapture,
      model: this.inference.publicStatus(),
    };
  }
}
