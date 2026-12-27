import path from 'node:path';
import { NodeRegistry } from '../../../src/nodes/NodeRegistry.ts';
import { getLocalInferenceRuntime, LocalInferenceRuntime } from '../../../src/inference/LocalInferenceRuntime.ts';
import type { CreativeIntegrityRequest } from '../../../src/creative/CreativeIntegrityProtocol.ts';
import { DaisyAgent } from '../brain/DaisyAgent.ts';
import { DaisyPersistentMemory } from '../brain/DaisyPersistentMemory.ts';
import { DaisyActivationGate } from '../brain/DaisyActivationGate.ts';
import { DaisyRuntime } from './runtime/DaisyRuntime.ts';
import { MmtiTrackCoordinator } from './runtime/MmtiTrackCoordinator.ts';
import { PermissionKernel } from './permissions/PermissionKernel.ts';
import { ProcessLayer } from './process/ProcessLayer.ts';
import { SystemTools, type ToolId } from './system-tools/SystemTools.ts';
import type { PlatformTarget } from './types.ts';

export interface DaisyOSOptions {
  root?: string;
  platform?: PlatformTarget;
  inferenceRuntime?: LocalInferenceRuntime;
}

export class UnifiedDaisyAIOS {
  readonly runtime: DaisyRuntime;
  readonly permissions: PermissionKernel;
  readonly processes: ProcessLayer;
  readonly tools: SystemTools;
  readonly inference: LocalInferenceRuntime;
  readonly agent: DaisyAgent;
  readonly mmti: MmtiTrackCoordinator;
  private readonly root: string;

  constructor(options: DaisyOSOptions = {}) {
    this.root = path.resolve(options.root ?? process.cwd());
    this.runtime = DaisyRuntime.getInstance(options.platform);
    this.runtime.boot();
    this.permissions = new PermissionKernel();
    this.processes = new ProcessLayer();
    this.tools = new SystemTools(this.permissions, this.processes, this.root);
    this.inference = options.inferenceRuntime ?? getLocalInferenceRuntime();
    this.agent = new DaisyAgent(this.inference);
    this.mmti = new MmtiTrackCoordinator();
    this.refreshActivation();
  }

  private refreshActivation() {
    const record = DaisyActivationGate.read();
    this.runtime.setActivation(record?.status ?? 'BLOCKED');
    return record;
  }

  async status() {
    const record = this.refreshActivation();
    const nodes = NodeRegistry.getInstance().getAllNodes();
    const databaseConfigured = Boolean((process.env.DAISY_MEMORY_DATABASE_URL || process.env.DATABASE_URL || process.env.NEON_DATABASE_URL) && process.env.DAISY_MEMORY_EXPECTED_DB_HOST && process.env.SOLVEX_ENV);
    const queueConfigured = Boolean(process.env.SOLVEX_ENTERPRISE_DATABASE_URL);
    const recursiveWorkerEnabled = process.env.DAISY_MMTI_MEMORY_WORKER_ENABLED === 'true';
    return {
      os_name: 'Daisy AI OS',
      package_mode: 'APPLICATION_SHELL',
      runtime: this.runtime.snapshot(),
      claim_scope: this.runtime.claimScope(),
      activation_gate: {
        status: record?.status ?? 'BLOCKED',
        reason: record?.reason ?? 'No commit-bound, verified activation record is available.',
      },
      // MMTAI is Daisy's storage-and-recursive-processing infrastructure. Legacy MMTI values remain workload lanes.
      mmatai: {
        name: 'Modular Multi-Track Autonomous Infrastructure',
        architecture: 'DUAL_RAIL_STORAGE_AND_RECURSIVE_PROCESSING',
        rails: {
          storage: {
            responsibility: 'DURABLE_STATE_MEMORY_AND_ARTIFACT_PERSISTENCE',
            daisy_learning_bubbles: databaseConfigured ? 'NEON_CONFIGURED_SCHEMA_UNVERIFIED' : 'NOT_CONFIGURED',
            persistence_backend: databaseConfigured ? 'NEON_DURABLE_STORE_SCHEMA_UNVERIFIED' : 'NOT_CONFIGURED',
            integrity: 'CONTENT_HASHED_TENANT_PARTITIONS',
          },
          recursive_processing: {
            responsibility: 'PARADOX_ENGINE_REASONING_REFINEMENT_AND_RECURSIVE_WORK',
            brain: 'PARADOX_ENGINE_WITHIN_DAISY',
            durable_queue: queueConfigured ? 'DATABASE_CONFIGURED_SCHEMA_UNVERIFIED' : 'NOT_CONFIGURED',
            memory_index_worker: recursiveWorkerEnabled ? 'OPTED_IN_LIVE_HEALTH_NOT_ATTESTED' : 'DISABLED',
          },
        },
        exchange: 'PROCESSING_RESULTS_RETURN_TO_STORAGE_AS_VERSIONED_CONTENT_ADDRESSED_RECORDS',
        execution_boundary: {
          authority: 'KINETIC_AND_VERIFIER_POLICY_ONLY',
          daisy_docker_authority: 'NONE',
          queue_admission_is_execution_authorization: false,
        },
        readiness: databaseConfigured && queueConfigured && recursiveWorkerEnabled ? 'CONFIGURED_NOT_LIVE_ATTESTED' : 'PARTIALLY_CONFIGURED',
      },
      mmti: {
        mode: 'LEGACY_WORKLOAD_LANES',
        docker_authority: 'GUEST_RUNNER_ONLY',
        tracks: this.mmti.snapshot(),
        status: 'ADMISSION_COORDINATION_ONLY',
      },
      nodes: {
        registered: nodes.length,
        live_probed: 0,
        status: 'REGISTERED_NOT_PROBED',
      },
      paradox_corpus: {
        required: 120,
        dfrl_required: 88,
        dh_required: 32,
        activation_receipt_available: record?.status === 'ACTIVE',
        status: record ? 'ATTESTED_BY_GATE_RECORD' : 'NOT_ATTESTED',
      },
      process_layer: {
        kind: 'LOGICAL_ONLY',
        logical_handles: this.processes.list().length,
        host_processes_inspected: false,
      },
      learning_bubble_store: {
        configured: databaseConfigured,
        status: databaseConfigured ? 'NEON_CONFIGURED_SCHEMA_UNVERIFIED' : 'NOT_CONFIGURED',
        durability: databaseConfigured ? 'DATABASE_SCHEMA_AND_RLS_MUST_BE_VERIFIED' : 'NOT_ATTESTED',
        path_exposed: false,
      },
      inference: this.inference.publicStatus(),
    };
  }

  invokeTool(tool: ToolId, args: Record<string, unknown> = {}) {
    const integrity: CreativeIntegrityRequest = {
      task: 'Run a read-only local diagnostic tool.',
      output: JSON.stringify({ tool, args }),
      mode: 'ANALYTICAL',
      evidenceLabel: 'UNVERIFIED',
      audience: 'local operator',
      domain: 'Daisy AI OS read-only diagnostics',
      assessments: {
        taskRelevance: 'PASS',
        contextualAppropriateness: 'PASS',
        safety: 'PASS',
        evidenceIntegrity: 'PASS',
      },
    };
    return this.tools.invoke('daisy', tool, args, integrity);
  }

  ask(prompt: string) {
    return this.agent.ask(prompt);
  }

  askForTenant(prompt: string, tenantId: string) {
    if (!/^[A-Za-z0-9][A-Za-z0-9:_-]{0,127}$/.test(tenantId)) {
      throw new Error('DAISY_TENANT_SCOPE_INVALID');
    }
    const tenantAgent = new DaisyAgent(this.inference, new DaisyPersistentMemory(undefined, tenantId));
    return tenantAgent.ask(prompt, {
      tenantId,
      captureMemory: process.env.DAISY_CUSTOMER_MEMORY_PERSISTENCE_ATTESTED === 'true',
    });
  }

  auditTail(limit = 50) {
    return this.permissions.list().slice(-Math.max(1, Math.min(100, limit)));
  }

  getRoot() {
    return this.root;
  }
}
