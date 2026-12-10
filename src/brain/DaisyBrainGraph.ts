import { createHash } from 'node:crypto';
import { NodeRegistry } from '../nodes/NodeRegistry';

export interface TetherDefinition {
  tether_id: string;
  from_node_id: string;
  to_node_id: string;
  relation: string;
  enabled: boolean;
  source_ref: string;
  weight?: number;
}

export interface TetherManifest {
  schema_version: '1.0.0';
  topology_id: string;
  expected_node_count: 54;
  source_ref: string;
  source_sha256: string;
  tethers: TetherDefinition[];
}

export interface TetherGraphValidation {
  valid: boolean;
  node_count: number;
  tether_count: number;
  manifest_sha256: string | null;
  errors: string[];
}

/**
 * Validates the 54-node logical brain and its source-backed tether relationships.
 * The 120 paradox/operator records are a separate corpus and never define an
 * edge count. This class validates supplied tethers; it does not invent them.
 */
export class DaisyTetherGraph {
  static validate(manifest: TetherManifest): TetherGraphValidation {
    const errors: string[] = [];
    const nodes = NodeRegistry.getInstance().getAllNodes();
    const known = new Set(nodes.map((node) => node.node_id));

    if (manifest?.schema_version !== '1.0.0') errors.push('Unsupported tether manifest schema.');
    if (manifest?.expected_node_count !== 54) errors.push('Manifest must declare 54 canonical logical nodes.');
    if (nodes.length !== 54) errors.push(`Runtime NodeRegistry must expose exactly 54 logical nodes; found ${nodes.length}.`);
    if (!manifest?.topology_id?.trim()) errors.push('Missing topology_id.');
    if (!manifest?.source_ref?.trim()) errors.push('Missing authoritative source_ref.');
    if (!/^[a-f0-9]{64}$/i.test(manifest?.source_sha256 ?? '')) errors.push('source_sha256 must be a SHA-256 digest.');
    if (!Array.isArray(manifest?.tethers) || manifest.tethers.length === 0) {
      errors.push('At least one source-backed tether definition is required.');
    }

    const ids = new Set<string>();
    for (const edge of manifest?.tethers ?? []) {
      if (!edge.tether_id?.trim() || ids.has(edge.tether_id)) errors.push(`Missing or duplicate tether id: ${edge.tether_id || '(empty)'}`);
      ids.add(edge.tether_id);
      if (!known.has(edge.from_node_id)) errors.push(`Unknown source node ${edge.from_node_id} for ${edge.tether_id}.`);
      if (!known.has(edge.to_node_id)) errors.push(`Unknown target node ${edge.to_node_id} for ${edge.tether_id}.`);
      if (edge.from_node_id === edge.to_node_id) errors.push(`Self-tether is not accepted for ${edge.tether_id}.`);
      if (!edge.relation?.trim()) errors.push(`Missing relation for ${edge.tether_id}.`);
      if (edge.weight !== undefined && (!Number.isFinite(edge.weight) || edge.weight < 0 || edge.weight > 1)) {
        errors.push(`Invalid weight for ${edge.tether_id}.`);
      }
      if (typeof edge.enabled !== 'boolean') errors.push(`Invalid enabled flag for ${edge.tether_id}.`);
      if (!edge.source_ref?.trim()) errors.push(`Missing edge source reference for ${edge.tether_id}.`);
    }

    const manifestSha256 = manifest ? createHash('sha256').update(JSON.stringify(manifest)).digest('hex') : null;
    return {
      valid: errors.length === 0,
      node_count: nodes.length,
      tether_count: manifest?.tethers?.length ?? 0,
      manifest_sha256: manifestSha256,
      errors,
    };
  }

  constructor(readonly manifest: TetherManifest) {
    const result = DaisyTetherGraph.validate(manifest);
    if (!result.valid) throw new Error(`DAISY_TETHER_GRAPH_REJECTED: ${result.errors.join(' | ')}`);
  }

  neighbors(nodeId: string): TetherDefinition[] {
    return this.manifest.tethers.filter((edge) =>
      edge.enabled && (edge.from_node_id === nodeId || edge.to_node_id === nodeId)
    );
  }
}

/** @deprecated Use TetherDefinition. */
export type SynapseDefinition = TetherDefinition;
/** @deprecated Use TetherManifest. */
export type SynapseManifest = TetherManifest;
/** @deprecated Use TetherGraphValidation. */
export type BrainGraphValidation = TetherGraphValidation;
/** @deprecated Use DaisyTetherGraph. */
export const DaisyBrainGraph = DaisyTetherGraph;
