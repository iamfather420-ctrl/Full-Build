/**
 * Daisy OS permission kernel.
 * The current native shell authorizes only a fixed read-only diagnostic allowlist.
 */
import type { PermissionGrant } from '../types.ts';

const READ_ONLY_TOOL_RESOURCES = new Set([
  'tool:fs_list',
  'tool:proc_status',
  'tool:mem_summary',
  'tool:audit_tail',
  'tool:node_ping',
]);

export class PermissionKernel {
  private grants: PermissionGrant[] = [];

  request(subject: string, resource: string, action: PermissionGrant['action']): PermissionGrant {
    const readOnlyTool = action === 'execute' && READ_ONLY_TOOL_RESOURCES.has(resource);
    const allowedSubject = subject === 'daisy' || subject === 'operator' || subject === 'trustee' || subject === 'system';
    const publicRead = action === 'read' && resource.startsWith('public:');
    const allowed = (readOnlyTool && allowedSubject) || publicRead;

    const grant: PermissionGrant = {
      subject,
      resource,
      action,
      granted: allowed,
      reason: allowed
        ? 'Daisy OS read-only policy allow'
        : 'Fail-closed: insufficient privilege or resource is not in the read-only allowlist',
    };
    this.grants.push(grant);
    return grant;
  }

  list(): PermissionGrant[] {
    return [...this.grants];
  }
}
