import { createHash } from 'node:crypto';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DaisyTetherGraph, type TetherManifest } from '../brain/DaisyBrainGraph.ts';
import { FileLearningBubbleStore } from '../brain/FileLearningBubbleStore.ts';
import { LearningBubbleRegistry } from '../brain/LearningBubbleRegistry.ts';
import { submitAssertion, type DiscoveryReview } from '../discovery/DiscoverEngineClient.ts';
import { BuildLedger } from '../dipstick/BuildLedger.ts';
import { LocalInferenceRuntime } from '../inference/LocalInferenceRuntime.ts';
import { DaisySubsystemExecutors } from '../nodes/DaisySubsystemExecutors.ts';
import { runTetherNetwork } from '../../artifacts/api-server/src/lib/tether-network.ts';
import { SwarmForge } from '../swarm/SwarmForge.ts';
import { applySgd, assembleTensors, evaluate, generateDataset, loadKernel, planBuild, splitParts, validateWeights } from '../../packages/daisy-weight-engine/src/index.ts';

export interface EcosystemStep {
  step: string;
  status: 'COMPLETED' | 'WITHHELD' | 'BLOCKED';
  detail: string;
}

const ARCHITECTURE = { name: 'daisy-seed', family: 'mlp-classifier' as const, inputSize: 2, hiddenSizes: [8], outputSize: 1, seed: 42 };

export function hasUsableLocalPlan(
  generation: { status: string; text?: string },
  runtimeReady: boolean,
): boolean {
  return runtimeReady && generation.status === 'OK' && Boolean(generation.text?.trim());
}

export function hasUsableInferenceCompletion(result: { status: string; text?: string }): boolean {
  return result.status === 'OK' && typeof result.text === 'string' && result.text.trim().length > 0;
}

export async function routeModelCompletionToBrainPlanner(
  result: { status: string; text?: string },
  runtimeReady: boolean,
  executeNode: (nodeId: string, payload?: Record<string, unknown>) => Promise<{ status: string; evidence?: Record<string, unknown> }>,
): Promise<{ status: 'COMPLETED' | 'BLOCKED'; detail: string }> {
  if (!runtimeReady || !hasUsableInferenceCompletion(result)) {
    return { status: 'BLOCKED', detail: 'A ready local runtime and non-empty successful model completion are required before DN-43 planning.' };
  }
  let planned: { status: string; evidence?: Record<string, unknown> };
  try {
    planned = await executeNode('DN-43', { goal: result.text!.trim() });
  } catch {
    return { status: 'BLOCKED', detail: 'DN-43 planner invocation failed closed.' };
  }
  if (planned.status !== 'SUCCESS' || planned.evidence?.goal_decomposition_executed !== true) {
    return { status: 'BLOCKED', detail: 'DN-43 did not produce successful deterministic goal-decomposition evidence.' };
  }
  return { status: 'COMPLETED', detail: 'The local model completion reached DN-43 and deterministic goal decomposition completed. This is not execution authorization.' };
}

export async function runUnifiedScenario(objective: string, discovery?: { baseUrl: string; token: string; body: unknown }): Promise<{
  steps: EcosystemStep[];
  discovery: DiscoveryReview | null;
  languageModelReady: boolean;
  parameterCount: number;
  artifactSha256: string | null;
}> {
  const steps: EcosystemStep[] = [];
  const runtime = new LocalInferenceRuntime();
  const beforeGeneration = await runtime.probe();
  const generation = await runtime.generate({ messages: [{ role: 'user', content: objective }] });
  const generatedPlanReady = hasUsableLocalPlan(generation, runtime.isReady());
  steps.push({
    step: 'language-model-plan',
    status: generatedPlanReady ? 'COMPLETED' : 'BLOCKED',
    detail: generatedPlanReady
      ? `Model ${runtime.getInfo().modelId ?? 'unlabeled'} returned a non-empty local plan after generation.`
      : beforeGeneration.ready
        ? 'The model was loadable but did not return a valid non-empty completion. No simulated plan was generated.'
        : 'GGUF model or inference engine is not configured. No simulated plan was generated.',
  });

  let tetherNetworkReady = false;
  try {
    const tether = runTetherNetwork({
      title: objective.slice(0, 160),
      description: objective,
      category: 'GENERAL_PURPOSE',
    });
    tetherNetworkReady = tether.corpus.considered === 120
      && tether.corpus.composition.dfrl === 88
      && tether.corpus.composition.dh === 32
      && tether.brain.canonical_nodes === 54;
    steps.push({
      step: 'tether-event-network',
      status: tetherNetworkReady ? 'COMPLETED' : 'BLOCKED',
      detail: `Evaluated ${tether.corpus.considered} paradox records (88 DFRL + 32 DH); observed ${tether.tether_bubble.event_links} runtime-derived event links across ${tether.brain.activated_nodes} activated nodes of 54. Routing/activation only—not semantic proof or execution of every node.`,
    });
  } catch {
    steps.push({
      step: 'tether-event-network',
      status: 'BLOCKED',
      detail: 'The source-backed 120-record corpus or canonical 54-node registry failed runtime validation.',
    });
  }

  // An optional static manifest is an additional source-backed artifact, not
  // a prerequisite for the event-derived Tether Bubble architecture.
  const manifestPath = process.env.DAISY_TETHER_MANIFEST;
  if (manifestPath) {
    try {
      const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as TetherManifest;
      const graph = DaisyTetherGraph.validate(manifest);
      steps.push({
        step: 'canonical-tether-manifest',
        status: graph.valid ? 'COMPLETED' : 'BLOCKED',
        detail: graph.valid
          ? `Loaded ${graph.tether_count} source-backed manifest links across ${graph.node_count} logical nodes.`
          : graph.errors.join(' '),
      });
    } catch {
      steps.push({
        step: 'canonical-tether-manifest',
        status: 'BLOCKED',
        detail: 'The optional tether manifest could not be read or parsed; the event-derived Tether Bubble remains independently evaluated.',
      });
    }
  }

  const subsystemExecutors = new DaisySubsystemExecutors();
  const brainPlan = await routeModelCompletionToBrainPlanner(
    generation,
    runtime.isReady(),
    (nodeId, payload) => subsystemExecutors.executeNode(nodeId, payload),
  );
  steps.push({ step: 'model-to-brain-planner', status: brainPlan.status, detail: brainPlan.detail });

  const genesis = await subsystemExecutors.executeNode('DN-01');
  steps.push({
    step: 'node-dn-01',
    status: genesis.status === 'SUCCESS' ? 'COMPLETED' : 'BLOCKED',
    detail: `DN-01 ${genesis.status}, scope ${genesis.claim_scope}. This does not make all 54 nodes operational.`,
  });

  const bubbleDir = await mkdtemp(path.join(tmpdir(), 'daisy-bubbles-'));
  const observation = 'Unreviewed observation from the reference scenario.';
  const bubble = new LearningBubbleRegistry(new FileLearningBubbleStore(bubbleDir)).create({
    content: observation,
    source: {
      source_id: 'scenario',
      source_type: 'local-run',
      captured_at: new Date().toISOString(),
      source_sha256: createHash('sha256').update(objective).digest('hex'),
      captured_content_sha256: createHash('sha256').update(observation).digest('hex'),
    },
    evidence_refs: [],
    verification: 'UNREVIEWED',
    license_status: 'UNKNOWN',
    paradox_ids: [],
    node_ids: ['DN-01'],
    tether_ids: [],
    contradiction_refs: [],
  });
  steps.push({
    step: 'learning-bubble',
    status: bubble.training_eligibility === 'INELIGIBLE' ? 'WITHHELD' : 'BLOCKED',
    detail: `Bubble ${bubble.bubble_id} reloaded from disk as ${bubble.training_eligibility}. It was not sent to training.`,
  });

  let discoveryReview: DiscoveryReview | null = null;
  if (!discovery) {
    steps.push({ step: 'discover-engine', status: 'BLOCKED', detail: 'No Discover-Engine URL was configured.' });
  } else {
    const response = await submitAssertion(discovery.baseUrl, discovery.token, discovery.body);
    discoveryReview = response.review;
    steps.push({
      step: 'discover-engine',
      status: response.review?.withheld ? 'WITHHELD' : 'BLOCKED',
      detail: response.review
        ? `${response.review.service} returned ${response.review.reviewStatus}; publishable=${response.review.publishable}.`
        : `Discover-Engine HTTP ${response.status}.`,
    });
  }

  const build = BuildLedger.open(objective);
  BuildLedger.record(build.buildId, 'objective', objective);
  const model = loadKernel(ARCHITECTURE);
  const plan = planBuild(ARCHITECTURE, 2);
  const data = generateDataset(128, 2, 1, 12);
  const trained = applySgd(model, data.slice(0, 96), 0.03, 40);
  const validation = validateWeights(trained);
  if (!validation.valid) throw new Error(validation.errors.join('; '));
  const shards = splitParts(trained, 2);
  const swarm = new SwarmForge();
  swarm.register({ id: 'cpu-1', kind: 'cpu', available: true });
  swarm.register({ id: 'gpu-1', kind: 'gpu', available: false });
  const gpu = await swarm.runShard(build.buildId, 'gpu-shard', 'gpu-1', '', () => undefined);
  steps.push({ step: 'gpu-worker', status: gpu, detail: 'No GPU provider is configured.' });
  for (const [index, shard] of shards.entries()) {
    const artifact = JSON.stringify(shard);
    await swarm.runShard(build.buildId, `cpu-shard-${index}`, 'cpu-1', artifact, () => undefined);
  }
  const assembled = assembleTensors(shards, trained);
  const directory = await mkdtemp(path.join(tmpdir(), 'daisy-weights-'));
  const artifactPath = path.join(directory, 'reference-mlp.json');
  const bytes = JSON.stringify(assembled);
  await writeFile(artifactPath, bytes);
  const artifactSha256 = createHash('sha256').update(bytes).digest('hex');
  BuildLedger.record(build.buildId, 'artifact', `${artifactPath} ${artifactSha256}`);
  const loss = evaluate(assembled, data.slice(96));
  steps.push({
    step: 'cpu-weight-engine',
    status: 'COMPLETED',
    detail: `Reference MLP only, ${plan.totalParameters} parameters, holdout loss ${loss}. This is not the language model.`,
  });
  steps.push({
    step: 'production',
    status: 'BLOCKED',
    detail: 'Production deployment, payment capture, and live Neon migration were not authorized.',
  });
  BuildLedger.close(build.buildId);
  return { steps, discovery: discoveryReview, languageModelReady: runtime.isReady(), parameterCount: plan.totalParameters, artifactSha256 };
}
