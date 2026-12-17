import {
  DaisyActivationGate as AuthoritativeDaisyActivationGate,
} from '../../../src/brain/DaisyActivationGate.ts';

export type {
  DaisyActivationStatus,
  DaisyActivationGateRecord,
} from '../../../src/brain/DaisyActivationGate.ts';

/**
 * Daisy OS delegates activation to the authoritative commit-bound gate.
 * This wrapper deliberately adds no weaker local activation path.
 */
export class DaisyActivationGate {
  static read() {
    return AuthoritativeDaisyActivationGate.read();
  }

  static assertActive() {
    return AuthoritativeDaisyActivationGate.assertActive();
  }

  static isActive() {
    return AuthoritativeDaisyActivationGate.isActive();
  }
}
