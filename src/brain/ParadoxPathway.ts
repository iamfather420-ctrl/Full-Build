import type { TetherEdge } from './DaisyReasoningKernel';

/**
 * Canonical executable self-reference pathway, aligned to the authoritative
 * DH-P registry. Grelling-Nelson is DH-P-005; Curry is DH-P-006.
 * Both are executed by the existing DN-23 verifier node; no 55th node is added.
 */
export const EXECUTABLE_PARADOXES = [
  { paradoxCode: 'DH-P-001', theorem: 'THM-ZENO-ARCHIMEDEAN-06', nodeId: 'DN-24' },
  { paradoxCode: 'DH-P-002', theorem: 'THM-RUSSELL-01', nodeId: 'DN-21' },
  { paradoxCode: 'DH-P-003', theorem: 'THM-BARBER-02', nodeId: 'DN-22' },
  { paradoxCode: 'DH-P-004', theorem: 'THM-LIAR-03', nodeId: 'DN-26' },
  { paradoxCode: 'DH-P-005', theorem: 'DH-FORMAL-GRELLING-NELSON', nodeId: 'DN-23' },
  { paradoxCode: 'DH-P-006', theorem: 'THM-CURRY-04', nodeId: 'DN-23' },
] as const;

export function paradoxSolverEdges(): TetherEdge[] {
  return EXECUTABLE_PARADOXES.map((item) => ({
    from: 'DN-20',
    to: item.nodeId,
    relation: item.paradoxCode,
  }));
}
