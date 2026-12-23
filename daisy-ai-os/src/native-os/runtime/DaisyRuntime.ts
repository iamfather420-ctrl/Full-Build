/**
 * Daisy application-shell runtime.
 * Booting the process is not proof of activation or production authority.
 */
import type { PlatformTarget, RuntimeState, ClaimScope } from '../types.ts';

export class DaisyRuntime {
  private static instance: DaisyRuntime | null = null;
  private startedAt = Date.now();
  private state: RuntimeState;

  private constructor(platform: PlatformTarget = 'linux') {
    this.state = {
      os_name: 'Daisy AI OS',
      version: '1.0.0-native',
      environment: 'local',
      platform,
      uptime_ms: 0,
      activation: 'INACTIVE',
    };
  }

  static getInstance(platform?: PlatformTarget): DaisyRuntime {
    if (!DaisyRuntime.instance) {
      DaisyRuntime.instance = new DaisyRuntime(platform);
    }
    return DaisyRuntime.instance;
  }

  boot(): RuntimeState {
    this.state.uptime_ms = Date.now() - this.startedAt;
    return this.snapshot();
  }

  setActivation(status: RuntimeState['activation']): RuntimeState {
    this.state.activation = status;
    return this.snapshot();
  }

  halt(reason = 'operator'): RuntimeState {
    void reason;
    this.state.activation = 'BLOCKED';
    this.state.uptime_ms = Date.now() - this.startedAt;
    return this.snapshot();
  }

  snapshot(): RuntimeState {
    this.state.uptime_ms = Date.now() - this.startedAt;
    return { ...this.state };
  }

  claimScope(): ClaimScope {
    if (this.state.activation !== 'ACTIVE') return 'BLOCKED';
    return this.state.environment === 'local' ? 'LOCAL_VERIFIED' : 'SANDBOX_VERIFIED';
  }
}
