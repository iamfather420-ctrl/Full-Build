import { createHash } from 'node:crypto';
import { z } from 'zod';
import { NodeRegistry } from '../nodes/NodeRegistry';
import { REAL_88_PARADOX_REGISTRY } from '../data/paradoxData';
import { DH_BOOTSTRAP_PARADOXES } from '../paradoxes/DHBootstrapParadoxRegistry';

const sha256Hex = z.string().regex(/^[a-f0-9]{64}$/i);
const commitSha = z.string().regex(/^[a-f0-9]{40}$/i);

export const TetherBindingSchema = z.object({
  tetherIndex: z.number().int().min(1).max(120),
  tetherId: z.string().regex(/^TETHER-(00[1-9]|0[1-9][0-9]|1[01][0-9]|120)$/),
  synapseId: z.string().min(1).max(128),
  sourceNodeId: z.string().min(1).max(128),
  targetNodeId: z.string().min(1).max(128),
  contractDomain: z.enum(['DFRL', 'DH']),
  contractId: z.string().regex(/^(DFRL-P-(0[0-9]{2})|DH-P-(0[0-9]{2}))$/),
  evidencePolicy: z.literal('WITHHELD_ONLY'),
  executionAuthorized: z.literal(false),
  weightBindingState: z.enum([
    'UNBOUND',
    'REFERENCE_TRAINER_ONLY',
    'HELD_OUT_EVAL_PENDING',
    'VERIFIED_ARTIFACT',
  ]),
}).strict();

export const LearningBubbleManifestSchema = z.object({
  schemaVersion: z.literal('1.0.0'),
  nodeRegistryCount: z.literal(54),
  expectedTethers: z.literal(120),
  dfrlContractCount: z.literal(88),
  dhContractCount: z.literal(32),
  sourceCommitSha: commitSha,
  synapseManifestSha256: sha256Hex,
  tethers: z.array(TetherBindingSchema).length(120),
}).strict();

export type TetherBinding = z.infer<typeof TetherBindingSchema>;
export type LearningBubbleManifest = z.infer<typeof LearningBubbleManifestSchema>;

export interface LearningBubbleValidationContext {
  /** The exact commit being tested/deployed, never a user-supplied manifest value. */
  activeSourceCommitSha: string;
  /** Exact UTF-8 bytes read from the configured authoritative synapse manifest file. */
  synapseManifestRaw: string;
}

export interface LearningBubbleValidation {
  valid: boolean;
  manifest: LearningBubbleManifest | null;
  tetherCount: number;
  nodeCount: number;
  synapseCount: number;
  errors: string[];
}

interface LoadedSynapseManifest {
  expectedSynapses: number;
  synapses: unknown[];
}

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function expectedContractIds(): { dfrl: Set<string>; dh: Set<string> } {
  return {
    dfrl: new Set(REAL_88_PARADOX_REGISTRY.map((item) => item.code)),
    dh: new Set(DH_BOOTSTRAP_PARADOXES.map((item) => item.code)),
  };
}

/**
 * Validates a source-backed 120-tether binding against the live 54-node registry,
 * the canonical 88+32 contract catalogs, the active source commit, and the exact
 * bytes of the loaded synapse manifest. This validator creates no topology and
 * grants no execution authority.
 */
export function validateLearningBubbleManifest(
  input: unknown,
  context: LearningBubbleValidationContext,
): LearningBubbleValidation {
  const errors: string[] = [];
  const parsed = LearningBubbleManifestSchema.safeParse(input);
  const manifest = parsed.success ? parsed.data : null;

  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      errors.push(`${issue.path.join('.') || 'manifest'}: ${issue.message}`);
    }
  }

  const nodes = NodeRegistry.getInstance().getAllNodes();
  const knownNodes = new Set(nodes.map((node) => node.node_id));
  if (nodes.length !== 54) errors.push(`Runtime node registry must contain exactly 54 nodes; found ${nodes.length}.`);

  const activeCommit = context.activeSourceCommitSha?.toLowerCase();
  if (!commitSha.safeParse(activeCommit).success) {
    errors.push('Active source commit must be a 40-character SHA-1 commit hash.');
  }
  if (manifest && manifest.sourceCommitSha.toLowerCase() !== activeCommit) {
    errors.push('Manifest sourceCommitSha does not match the active source commit.');
  }

  let loadedSynapses: LoadedSynapseManifest | null = null;
  try {
    const value: unknown = JSON.parse(context.synapseManifestRaw);
    if (
      typeof value === 'object' && value !== null &&
      'expectedSynapses' in value && 'synapses' in value &&
      typeof (value as { expectedSynapses?: unknown }).expectedSynapses === 'number' &&
      Array.isArray((value as { synapses?: unknown }).synapses)
    ) {
      loadedSynapses = value as LoadedSynapseManifest;
    } else {
      errors.push('Loaded synapse manifest must expose expectedSynapses and a synapses array.');
    }
  } catch {
    errors.push('Loaded synapse manifest is not valid JSON.');
  }

  const actualSynapseHash = sha256(context.synapseManifestRaw);
  if (manifest && manifest.synapseManifestSha256.toLowerCase() !== actualSynapseHash) {
    errors.push('synapseManifestSha256 does not match the exact loaded synapse manifest bytes.');
  }

  const synapseIds = (loadedSynapses?.synapses ?? []).map((entry): string => {\n    if (typeof entry !== 'object' || entry === null) return '';\n    const record = entry as { id?: unknown; synapseId?: unknown };\n    const id = record.id ?? record.synapseId;\n    return typeof id === 'string' ? id : '';\n  });
  if (loadedSynapses && loadedSynapses.expectedSynapses !== 120) {
    errors.push(`Loaded synapse manifest must declare 120 entries; found ${loadedSynapses.expectedSynapses}.`);
  }
  if (synapseIds.length !== 120) {
    errors.push(`Loaded synapse manifest must contain exactly 120 synapse entries; found ${synapseIds.length}.`);
  }
  if (synapseIds.some((id) => !id.trim()) || new Set(synapseIds).size !== synapseIds.length) {
    errors.push('Loaded synapse IDs must be non-empty and unique.');
  }
  const loadedSynapseSet = new Set(synapseIds);

  const catalogs = expectedContractIds();
  if (catalogs.dfrl.size !== 88) errors.push(`Canonical DFRL catalog must contain 88 unique contracts; found ${catalogs.dfrl.size}.`);
  if (catalogs.dh.size !== 32) errors.push(`Canonical DH catalog must contain 32 unique contracts; found ${catalogs.dh.size}.`);

  if (manifest) {
    const seenTetherIds = new Set<string>();
    const seenSynapseIds = new Set<string>();
    const seenContractIds = new Set<string>();

    for (let i = 0; i < manifest.tethers.length; i++) {
      const tether = manifest.tethers[i];
      const expectedIndex = i + 1;
      const expectedDomain = expectedIndex <= 88 ? 'DFRL' : 'DH';
      const contractOrdinal = expectedIndex <= 88 ? expectedIndex : expectedIndex - 88;
      const expectedContractId = expectedIndex <= 88
        ? `DFRL-P-${String(contractOrdinal).padStart(3, '0')}`
        : `DH-P-${String(contractOrdinal).padStart(3, '0')}`;
      const expectedTetherId = `TETHER-${String(expectedIndex).padStart(3, '0')}`;

      if (tether.tetherIndex !== expectedIndex) errors.push(`Tether position ${i + 1} must have tetherIndex ${expectedIndex}.`);
      if (tether.tetherId !== expectedTetherId) errors.push(`Tether position ${i + 1} must be named ${expectedTetherId}.`);
      if (tether.contractDomain !== expectedDomain) errors.push(`${tether.tetherId} must use domain ${expectedDomain}.`);
      if (tether.contractId !== expectedContractId) errors.push(`${tether.tetherId} must bind to ${expectedContractId}.`);

      const catalog = expectedDomain === 'DFRL' ? catalogs.dfrl : catalogs.dh;
      if (!catalog.has(tether.contractId)) errors.push(`${tether.tetherId} references a contract absent from the canonical ${expectedDomain} catalog.`);
      if (!knownNodes.has(tether.sourceNodeId)) errors.push(`${tether.tetherId} references unknown source node ${tether.sourceNodeId}.`);
      if (!knownNodes.has(tether.targetNodeId)) errors.push(`${tether.tetherId} references unknown target node ${tether.targetNodeId}.`);
      if (tether.sourceNodeId === tether.targetNodeId) errors.push(`${tether.tetherId} cannot be a self-tether.`);
      if (!loadedSynapseSet.has(tether.synapseId)) errors.push(`${tether.tetherId} references synapse ${tether.synapseId} absent from the loaded manifest.`);

      if (seenTetherIds.has(tether.tetherId)) errors.push(`Duplicate tether ID ${tether.tetherId}.`);
      if (seenSynapseIds.has(tether.synapseId)) errors.push(`Duplicate synapse binding ${tether.synapseId}.`);
      if (seenContractIds.has(tether.contractId)) errors.push(`Duplicate contract binding ${tether.contractId}.`);
      seenTetherIds.add(tether.tetherId);
      seenSynapseIds.add(tether.synapseId);
      seenContractIds.add(tether.contractId);
    }

    if (seenSynapseIds.size !== 120 || [...loadedSynapseSet].some((id) => !seenSynapseIds.has(id))) {
      errors.push('Tether bindings must cover every loaded synapse exactly once.');
    }
  }

  return {
    valid: errors.length === 0,
    manifest,
    tetherCount: manifest?.tethers.length ?? 0,
    nodeCount: nodes.length,
    synapseCount: synapseIds.length,
    errors,
  };
}
