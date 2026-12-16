import { AUTHORITATIVE_32_DH_CONTRACTS } from "../formal/dhAuthoritativeFormalContracts";
import { ParadoxRegistry } from "./ParadoxRegistry";

export interface DhIdentityCollision {
  case_id: string;
  authoritative_name: string;
  public_name: string;
}

/**
 * Rejects a candidate that would reuse a canonical DH id for a different paradox.
 * The live registry and the authoritative contracts now share one identity.
 * Retired alternate names are provenance only and are not consulted here.
 */
export function dhIdentityCollisions(): DhIdentityCollision[] {
  const authoritative = new Map(AUTHORITATIVE_32_DH_CONTRACTS.map(contract => [contract.case_id, contract.name]));
  const collisions: DhIdentityCollision[] = [];
  for (const paradox of ParadoxRegistry.getInstance().getAllParadoxes()) {
    const authoritativeName = authoritative.get(paradox.code);
    if (authoritativeName && authoritativeName !== paradox.name) {
      collisions.push({
        case_id: paradox.code,
        authoritative_name: authoritativeName,
        public_name: paradox.name,
      });
    }
  }
  return collisions;
}

export interface ParadoxCandidateInput {
  caseId: string;
  name: string;
  statement: string;
}

/**
 * Accept a new paradox only as an unadmitted candidate.
 * Occupied or colliding ids are rejected. The 32 authoritative contracts
 * and the public registry are not modified.
 */
export function submitParadoxCandidate(input: ParadoxCandidateInput) {
  const corpusSizeBefore = AUTHORITATIVE_32_DH_CONTRACTS.length;
  const caseId = input.caseId.trim();
  const name = input.name.trim();
  const statement = input.statement.trim();
  if (!/^DH-P-\d{3}$/.test(caseId)) {
    return { status: "INVALID_ID" as const, admitted: false, corpus_modified: false, verification: "NOT_RUN" as const };
  }
  if (name.length < 3 || statement.length < 20) {
    return { status: "INVALID_STATEMENT" as const, admitted: false, corpus_modified: false, verification: "NOT_RUN" as const };
  }
  const collision = dhIdentityCollisions().find(item => item.case_id === caseId);
  if (collision) {
    return {
      status: "IDENTITY_COLLISION" as const,
      admitted: false,
      corpus_modified: AUTHORITATIVE_32_DH_CONTRACTS.length !== corpusSizeBefore,
      verification: "NOT_RUN" as const,
      collision,
    };
  }
  const occupied = AUTHORITATIVE_32_DH_CONTRACTS.some(contract => contract.case_id === caseId)
    || ParadoxRegistry.getInstance().getAllParadoxes().some(paradox => paradox.code === caseId);
  if (occupied) {
    return {
      status: "CORPUS_ID_OCCUPIED" as const,
      admitted: false,
      corpus_modified: AUTHORITATIVE_32_DH_CONTRACTS.length !== corpusSizeBefore,
      verification: "NOT_RUN" as const,
    };
  }
  return {
    status: "CANDIDATE_NOT_ADMITTED" as const,
    admitted: false,
    corpus_modified: AUTHORITATIVE_32_DH_CONTRACTS.length !== corpusSizeBefore,
    verification: "NOT_RUN" as const,
    candidate: {
      case_id: caseId,
      name,
      statement,
      evidence_status: "HYPOTHESIS_ONLY" as const,
    },
  };
}
