/**
 * Daisy OS read-only diagnostics.
 * Tool calls pass CICAP and a narrow native permission allowlist.
 * Results describe observed local data; they do not claim node execution.
 */
import { readdirSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { NodeRegistry } from '../../../../src/nodes/NodeRegistry.ts';
import { evaluateCreativeIntegrity, type CreativeIntegrityRequest } from '../../../../src/creative/CreativeIntegrityProtocol.ts';
import { PermissionKernel } from '../permissions/PermissionKernel.ts';
import { ProcessLayer } from '../process/ProcessLayer.ts';

export const TOOL_IDS = ['fs_list', 'proc_status', 'mem_summary', 'audit_tail', 'node_ping'] as const;
export type ToolId = typeof TOOL_IDS[number];

export function isToolId(value: unknown): value is ToolId {
  return typeof value === 'string' && (TOOL_IDS as readonly string[]).includes(value);
}

export interface ToolInvocationResult {
  ok: boolean;
  tool: ToolId;
  result: unknown;
  message: string;
  evidence_label: 'UNVERIFIED';
  side_effects: 'NONE';
  creative_integrity?: ReturnType<typeof evaluateCreativeIntegrity>;
}

export class SystemTools {
  private readonly permissions: PermissionKernel;
  private readonly processes: ProcessLayer;
  private readonly root: string;

  constructor(
    permissions: PermissionKernel,
    processes = new ProcessLayer(),
    root = process.cwd(),
  ) {
    this.permissions = permissions;
    this.processes = processes;
    this.root = path.resolve(root);
  }

  private blocked(tool: ToolId, message: string, creativeIntegrity?: ReturnType<typeof evaluateCreativeIntegrity>): ToolInvocationResult {
    return {
      ok: false,
      tool,
      result: null,
      message,
      evidence_label: 'UNVERIFIED',
      side_effects: 'NONE',
      creative_integrity: creativeIntegrity,
    };
  }

  invoke(
    subject: string,
    tool: ToolId,
    args: Record<string, unknown> = {},
    integrity?: CreativeIntegrityRequest,
  ): ToolInvocationResult {
    if (!integrity) {
      return this.blocked(tool, 'CICAP_BLOCKED: a contextual integrity assessment is required.');
    }

    const decision = evaluateCreativeIntegrity(integrity);
    if (decision.decision !== 'ALLOW') {
      return this.blocked(tool, 'CICAP_' + decision.decision + ': ' + decision.reasons.join(' '), decision);
    }

    const grant = this.permissions.request(subject, 'tool:' + tool, 'execute');
    if (!grant.granted) return this.blocked(tool, grant.reason, decision);

    switch (tool) {
      case 'fs_list': {
        const requested = typeof args.path === 'string' ? args.path : '.';
        try {
          const root = realpathSync(this.root);
          const candidate = path.resolve(root, requested);
          const lexicalInsideRoot = candidate === root || candidate.startsWith(root + path.sep);
          if (!lexicalInsideRoot) return this.blocked(tool, 'PATH_OUTSIDE_ROOT: filesystem inspection is confined to the configured Daisy OS root.', decision);
          const target = realpathSync(candidate);
          const insideRoot = target === root || target.startsWith(root + path.sep);
          if (!insideRoot) return this.blocked(tool, 'PATH_OUTSIDE_ROOT: filesystem inspection is confined to the configured Daisy OS root.', decision);
          const allEntries = readdirSync(target, { withFileTypes: true });
          const entries = allEntries.slice(0, 100).map((entry) => ({
            name: entry.name,
            kind: entry.isDirectory() ? 'directory' : entry.isSymbolicLink() ? 'symlink' : 'file',
          }));
          return {
            ok: true,
            tool,
            result: { root_relative_path: path.relative(root, target) || '.', entries, truncated: allEntries.length > 100 },
            message: 'Read-only directory listing completed.',
            evidence_label: 'UNVERIFIED',
            side_effects: 'NONE',
            creative_integrity: decision,
          };
        } catch {
          return this.blocked(tool, 'PATH_NOT_FOUND: the requested path is not available inside the configured root.', decision);
        }
      }
      case 'proc_status':
        return {
          ok: true,
          tool,
          result: {
            logical_processes: this.processes.list(),
            logical_process_count: this.processes.list().length,
            host_processes_inspected: false,
            status: 'LOGICAL_REGISTRY_ONLY',
          },
          message: 'Logical process registry inspected; host processes were not inspected.',
          evidence_label: 'UNVERIFIED',
          side_effects: 'NONE',
          creative_integrity: decision,
        };
      case 'mem_summary': {
        const memory = process.memoryUsage();
        return {
          ok: true,
          tool,
          result: {
            rss_bytes: memory.rss,
            heap_total_bytes: memory.heapTotal,
            heap_used_bytes: memory.heapUsed,
            external_bytes: memory.external,
            array_buffers_bytes: memory.arrayBuffers,
            source: 'node:process.memoryUsage',
          },
          message: 'Current Daisy OS server-process memory counters inspected.',
          evidence_label: 'UNVERIFIED',
          side_effects: 'NONE',
          creative_integrity: decision,
        };
      }
      case 'audit_tail': {
        const requested = Number(args.n ?? 10);
        const limit = Number.isFinite(requested) ? Math.max(1, Math.min(100, Math.floor(requested))) : 10;
        const events = this.permissions.list().slice(-limit);
        return {
          ok: true,
          tool,
          result: { events, returned: events.length, source: 'in-memory permission grant ledger' },
          message: 'Permission ledger tail inspected.',
          evidence_label: 'UNVERIFIED',
          side_effects: 'NONE',
          creative_integrity: decision,
        };
      }
      case 'node_ping': {
        const nodes = NodeRegistry.getInstance().getAllNodes();
        return {
          ok: true,
          tool,
          result: {
            registered_count: nodes.length,
            live_probe_count: 0,
            status: 'REGISTERED_NOT_PROBED',
            node_ids: nodes.map((node) => node.node_id),
          },
          message: 'Node registry inspected. Registration does not establish process liveness.',
          evidence_label: 'UNVERIFIED',
          side_effects: 'NONE',
          creative_integrity: decision,
        };
      }
      default:
        return this.blocked(tool, 'READ_ONLY_TOOL_NOT_AVAILABLE.', decision);
    }
  }
}
