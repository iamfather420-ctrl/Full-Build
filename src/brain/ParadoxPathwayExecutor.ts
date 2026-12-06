import { DaisyReasoningKernel, type CompositeCandidate, type ReasoningComponent } from './DaisyReasoningKernel';
import { EXECUTABLE_PARADOXES, paradoxSolverEdges } from './ParadoxPathway';
import { isAuthenticZ3ExecutionReceipt, Z3FormalProofEngine, type Z3ProofResult } from '../proofs/Z3FormalProofEngine';

export interface ParadoxPathwayProof {
  paradox_code: string;
  node_id: string;
  theorem_id: string;
  solver_result: Z3ProofResult['solver_result'];
  proved: boolean;
  authentic: boolean;
  certificate_sha256: string;
}

export interface ParadoxPathwayExecution {
  connection: 'FIVE_SOLVER_OUTPUTS_TO_COMPOSITE_REASONING_KERNEL';
  proofs: ParadoxPathwayProof[];
  candidate: CompositeCandidate | null;
  blocked_reason: string | null;
}

/**
 * Executes the five explicitly mapped paradox solvers and connects their
 * authentic receipts to the composite reasoning kernel. It does not invent
 * a sixth paradox, a synthetic sixth edge, or a new node/tether destination. The activation gate remains
 * authoritative: if the brain is not ACTIVE, candidate composition is withheld.
 */
export async function executeParadoxPathways(): Promise<ParadoxPathwayExecution> {
  const engine = Z3FormalProofEngine.getInstance();
  const proofs: ParadoxPathwayProof[] = [];
  const components: ReasoningComponent[] = [];

  for (const mapping of EXECUTABLE_PARADOXES) {
    try {
      const receipt = await engine.proveCatalogTheorem(mapping.theorem);
      const authentic = isAuthenticZ3ExecutionReceipt(receipt);
      proofs.push({
        paradox_code: mapping.paradoxCode,
        node_id: mapping.nodeId,
        theorem_id: mapping.theorem,
        solver_result: receipt.solver_result,
        proved: receipt.proved,
        authentic,
        certificate_sha256: receipt.certificate_sha256,
      });
      if (authentic && receipt.proved) {
        components.push({
          id: mapping.paradoxCode,
          kind: 'PARADOX',
          verified: true,
          provenance: `actual-z3:${mapping.theorem}:${receipt.certificate_sha256}`,
          relevance: 1,
        });
      }
    } catch {
      proofs.push({
        paradox_code: mapping.paradoxCode,
        node_id: mapping.nodeId,
        theorem_id: mapping.theorem,
        solver_result: 'error',
        proved: false,
        authentic: false,
        certificate_sha256: '',
      });
    }
  }

  if (proofs.length !== EXECUTABLE_PARADOXES.length ||
      proofs.some((proof) => !proof.authentic || !proof.proved) ||
      components.length !== EXECUTABLE_PARADOXES.length) {
    return {
      connection: 'FIVE_SOLVER_OUTPUTS_TO_COMPOSITE_REASONING_KERNEL',
      proofs,
      candidate: null,
      blocked_reason: 'At least one mapped solver did not produce an authentic successful Z3 receipt.',
    };
  }

  try {
    const candidate = new DaisyReasoningKernel().proposeCompositeCandidate(
      'PARADOX-PATHWAY-COMPOSITION',
      components,
      paradoxSolverEdges(),
      'Compose the five source-mapped paradox solver outputs into the next reasoning connection. This is a candidate only and requires fresh independent verification.'
    );
    return {
      connection: 'FIVE_SOLVER_OUTPUTS_TO_COMPOSITE_REASONING_KERNEL',
      proofs,
      candidate,
      blocked_reason: null,
    };
  } catch (error) {
    return {
      connection: 'FIVE_SOLVER_OUTPUTS_TO_COMPOSITE_REASONING_KERNEL',
      proofs,
      candidate: null,
      blocked_reason: error instanceof Error ? error.message : String(error),
    };
  }
}
