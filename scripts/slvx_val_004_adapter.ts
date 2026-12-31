/**
 * SLVX-VAL-004 registry adapter.
 *
 * This adapter binds to the authoritative SOLVEX registries and the stage
 * definitions used by SolutionPipeline. It is intentionally structural and
 * read-only: it does not instantiate SolutionPipeline, execute nodes, run
 * fault injections, authorize execution, or claim runtime verification.
 *
 * Canonical distinctions:
 * - 54 registered nodes (DN-36 is a policy interlock).
 * - 120 paradox cases = 88 DFRL + 32 DH. The DH contracts are also represented
 *   in ParadoxRegistry; DFRL is a separate registry in src/data/paradoxData.
 * - 46 system gates = 45 sequential system gates + GATE-46 closure.
 * - 21 pipeline-stage gates are an additional layer (67 gate definitions total).
 */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { NodeRegistry } from '../src/nodes/NodeRegistry';
import { ParadoxRegistry } from '../src/paradoxes/ParadoxRegistry';
import { REAL_88_PARADOX_REGISTRY } from '../src/data/paradoxData';
import { AUTHORITATIVE_32_DH_CONTRACTS } from '../src/formal/dhAuthoritativeFormalContracts';
import {
  CLOSURE_GATE_COUNT,
  PIPELINE_STAGE_GATE_COUNT,
  SOLVEX_VERIFICATION_GATES,
  SYSTEM_GATE_COUNT,
  TOTAL_VERIFICATION_GATE_COUNT,
  validateVerificationGateCatalog
} from '../src/verification/VerificationGateRegistry';
import { SOLUTION_PIPELINE_STAGE_NAMES } from '../src/solutions/SolutionPipeline';

export interface SlvxVal004RegistrySnapshot {
  schema_version: 'slvx-val-004.registry-snapshot.v1';
  evidence_scope: 'CATALOG_STRUCTURE_ONLY';
  nodes: {
    count: number;
    ids: string[];
    dn36: { id: string | null; name: string | null; category: string | null; execution_mode: string | null };
  };
  paradoxes: {
    dfrl_count: number;
    dfrl_ids: string[];
    dh_contract_count: number;
    dh_contract_ids: string[];
    paradox_registry_count: number;
    paradox_registry_ids: string[];
    total_unique_cases: number;
  };
  gates: {
    sequential_system_gate_count: number;
    closure_gate_count: number;
    system_gate_count_including_closure: number;
    pipeline_stage_gate_count: number;
    total_gate_definitions: number;
    closure_gate_id: string | null;
    system_gate_ids: string[];
    pipeline_gate_ids: string[];
    catalog_valid: boolean;
  };
  pipeline: {
    stage_count: number;
    stages: Array<{
      stage: number;
      name: string;
      gate_id: string;
      gate_name: string | null;
      name_matches_gate: boolean;
      mapping_status: 'MATCHED' | 'LABEL_DRIFT';
      runtime_execution_status: 'NOT_EVALUATED';
    }>;
    stage_14_boundary: string;
  };
  validation: {
    status: 'STRUCTURE_VALID' | 'STRUCTURE_INVALID';
    errors: string[];
    warnings: string[];
  };
  catalog_sha256: string;
}

const sorted = (values: string[]) => [...values].sort();
const unique = (values: string[]) => new Set(values).size === values.length;
const normalizeStageName = (name: string) => name.replace(/^Stage\s+\d+:\s*/, '').trim();

export function buildSlvxVal004RegistrySnapshot(): SlvxVal004RegistrySnapshot {
  const nodes = NodeRegistry.getInstance().getAllNodes();
  const dhParadoxes = ParadoxRegistry.getInstance().getAllParadoxes();
  const dfrlIds = REAL_88_PARADOX_REGISTRY.map(item => item.code);
  const dhContractIds = AUTHORITATIVE_32_DH_CONTRACTS.map(item => item.case_id);
  const dhRegistryIds = dhParadoxes.map(item => item.code);
  const nodeIds = nodes.map(node => node.id);
  const gateCatalog = validateVerificationGateCatalog();
  const systemGates = SOLVEX_VERIFICATION_GATES.filter(gate => gate.layer === 'SYSTEM');
  const pipelineGates = SOLVEX_VERIFICATION_GATES.filter(gate => gate.layer === 'PIPELINE');
  const closureGate = systemGates.find(gate => gate.id === 'GATE-46') ?? null;
  const pipelineStageNames = [...SOLUTION_PIPELINE_STAGE_NAMES];

  const errors: string[] = [];
  const warnings: string[] = [];
  const expectedNodeIds = Array.from({ length: 54 }, (_, index) => `DN-${String(index + 1).padStart(2, '0')}`);
  const expectedDfrlIds = Array.from({ length: 88 }, (_, index) => `DFRL-P-${String(index + 1).padStart(3, '0')}`);
  const expectedDhIds = Array.from({ length: 32 }, (_, index) => `DH-P-${String(index + 1).padStart(3, '0')}`);

  const dn36 = nodes.find(node => node.id === 'DN-36');
  if (nodes.length !== 54 || !unique(nodeIds) || expectedNodeIds.some(id => !nodeIds.includes(id))) {
    errors.push(`Node registry mismatch: expected 54 unique DN-01..DN-54 entries; found ${nodes.length}.`);
  }
  if (!dn36 || dn36.category !== 'SECURITY' || !/policy/i.test(dn36.name + ' ' + dn36.purpose)) {
    errors.push('DN-36 is missing or is not identifiable as the canonical policy interlock.');
  }

  if (dfrlIds.length !== 88 || !unique(dfrlIds) || expectedDfrlIds.some(id => !dfrlIds.includes(id))) {
    errors.push(`DFRL registry mismatch: expected 88 unique DFRL-P-001..088 entries; found ${dfrlIds.length}.`);
  }
  if (dhContractIds.length !== 32 || !unique(dhContractIds) || expectedDhIds.some(id => !dhContractIds.includes(id))) {
    errors.push(`Authoritative DH contract mismatch: expected 32 unique DH-P-001..032 entries; found ${dhContractIds.length}.`);
  }
  if (dhRegistryIds.length !== 32 || !unique(dhRegistryIds) ||
      JSON.stringify(sorted(dhRegistryIds)) !== JSON.stringify(sorted(dhContractIds))) {
    errors.push('ParadoxRegistry does not match the 32 authoritative DH contract identities.');
  }
  const allParadoxIds = [...dfrlIds, ...dhContractIds];
  if (allParadoxIds.length !== 120 || !unique(allParadoxIds)) {
    errors.push('Combined paradox catalog is not exactly 120 unique cases (88 DFRL + 32 DH).');
  }

  if (!gateCatalog.valid ||
      gateCatalog.system !== SYSTEM_GATE_COUNT ||
      gateCatalog.closure !== CLOSURE_GATE_COUNT ||
      gateCatalog.pipeline !== PIPELINE_STAGE_GATE_COUNT ||
      gateCatalog.total !== TOTAL_VERIFICATION_GATE_COUNT) {
    errors.push('Verification gate catalog validation failed or exported gate counts disagree.');
  }
  if (systemGates.length !== 46 || !closureGate || closureGate.id !== 'GATE-46') {
    errors.push('System gate layer must contain 45 sequential gates plus the distinct GATE-46 closure.');
  }
  if (pipelineGates.length !== 21) {
    errors.push(`Pipeline gate layer must contain 21 definitions; found ${pipelineGates.length}.`);
  }

  const pipelineById = new Map(pipelineGates.map(gate => [gate.id, gate]));
  const stages = pipelineStageNames.map((name, index) => {
    const gateId = `PIPE-${String(index + 1).padStart(2, '0')}`;
    const gate = pipelineById.get(gateId);
    const nameMatchesGate = Boolean(gate && normalizeStageName(name) === gate.name);
    if (!gate) errors.push(`Missing pipeline gate ${gateId} for SolutionPipeline stage ${index + 1}.`);
    else if (!nameMatchesGate) warnings.push(`Pipeline stage/gate label drift at ${gateId}: SolutionPipeline says "${name}"; gate catalog says "${gate.name}". Resolve semantic ownership before treating this stage as independently validated.`);
    return {
      stage: index + 1,
      name,
      gate_id: gateId,
      gate_name: gate?.name ?? null,
      name_matches_gate: nameMatchesGate,
      mapping_status: nameMatchesGate ? 'MATCHED' as const : 'LABEL_DRIFT' as const,
      runtime_execution_status: 'NOT_EVALUATED' as const
    };
  });
  if (pipelineStageNames.length !== 21) {
    errors.push(`SolutionPipeline stage definition count must be 21; found ${pipelineStageNames.length}.`);
  }

  const snapshotBody = {
    schema_version: 'slvx-val-004.registry-snapshot.v1' as const,
    evidence_scope: 'CATALOG_STRUCTURE_ONLY' as const,
    nodes: {
      count: nodes.length,
      ids: sorted(nodeIds),
      dn36: {
        id: dn36?.id ?? null,
        name: dn36?.name ?? null,
        category: dn36?.category ?? null,
        execution_mode: dn36?.execution_mode ?? null
      }
    },
    paradoxes: {
      dfrl_count: dfrlIds.length,
      dfrl_ids: sorted(dfrlIds),
      dh_contract_count: dhContractIds.length,
      dh_contract_ids: sorted(dhContractIds),
      paradox_registry_count: dhRegistryIds.length,
      paradox_registry_ids: sorted(dhRegistryIds),
      total_unique_cases: unique(allParadoxIds) ? allParadoxIds.length : new Set(allParadoxIds).size
    },
    gates: {
      sequential_system_gate_count: gateCatalog.system,
      closure_gate_count: gateCatalog.closure,
      system_gate_count_including_closure: systemGates.length,
      pipeline_stage_gate_count: gateCatalog.pipeline,
      total_gate_definitions: gateCatalog.total,
      closure_gate_id: closureGate?.id ?? null,
      system_gate_ids: sorted(systemGates.map(gate => gate.id)),
      pipeline_gate_ids: pipelineGates.map(gate => gate.id),
      catalog_valid: gateCatalog.valid
    },
    pipeline: {
      stage_count: pipelineStageNames.length,
      stages,
      stage_14_boundary: 'Stage 14 runtime is not evaluated. PIPE-14 is labelled Multi-Model Independent Oracle Attestation while SolutionPipeline labels stage 14 Independent First-Party Oracle Attestation; this is unresolved semantic label drift, not evidence of a first-party implementation.'
    }
  };
  const catalogSha256 = createHash('sha256').update(JSON.stringify(snapshotBody)).digest('hex');

  return {
    ...snapshotBody,
    validation: { status: errors.length === 0 ? 'STRUCTURE_VALID' : 'STRUCTURE_INVALID', errors, warnings },
    catalog_sha256: catalogSha256
  };
}

function main(): void {
  const snapshot = buildSlvxVal004RegistrySnapshot();
  const json = JSON.stringify(snapshot, null, 2);
  const outputIndex = process.argv.indexOf('--output');
  if (outputIndex >= 0) {
    const outputPath = process.argv[outputIndex + 1];
    if (!outputPath || outputPath.startsWith('--')) {
      throw new Error('--output requires a file path.');
    }
    const absolutePath = resolve(outputPath);
    mkdirSync(dirname(absolutePath), { recursive: true });
    writeFileSync(absolutePath, json + '\n', { encoding: 'utf8', flag: 'wx' });
  }
  process.stdout.write(json + '\n');
  if (snapshot.validation.status !== 'STRUCTURE_VALID') process.exitCode = 1;
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : '';
if (invokedPath && pathToFileURL(invokedPath).href === import.meta.url) main();
