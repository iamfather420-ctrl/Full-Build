# Vercel existing execution-facility inspection — 2026-12-01

**Mode:** Read-only account/project/sandbox inspection.  
**Owner constraint:** Existing infrastructure only; no new paid resources; no plan upgrade; do not modify existing resources without review.  
**Result:** EXISTING MICROVM SANDBOX CAPABILITY CONFIRMED / PRODUCTION WORKER-VERIFIER PAIR NOT ESTABLISHED.

## Accounts and teams inspected

Two connected Vercel accounts were inspected read-only.

### SolveX B2B Solutions

- Team: `SolveX B2B Solutions`
- Team ID: `team_uReepq4IFAwtT6YDQyGPnwQB`
- Plan: `hobby`
- Full-Build project: `full-build`
- Project ID: `prj_xDcwUu9Ls9OWsJ7EHuYGlKaqE5go`
- Repository: `iamfather420-ctrl/Full-Build`
- Framework: Vite
- Existing domains include `full-build-lake.vercel.app`, `full-build-solvex-b2b-solutions.vercel.app`, and the main-branch alias.
- Latest project deployment at inspection: BUILDING; project `live` field false. No deployment was created or changed during this inspection.

Other projects in this team:
- `autonomous-registry`: no named sandboxes.
- `solvex-kernel-registry-api`: no named sandboxes.

### SOLVEXB2B

- Team: `SOLVEXB2B`
- Team ID: `team_IQDyDSpnoweHstAHf8BT5JVq`
- Plan: `hobby`
- Projects inspected: `proof-before-power` and `uarefake`.
- Neither project has named sandboxes.

## Existing named sandboxes in Full-Build

Four named sandboxes were found in the Full-Build Vercel project. All were STOPPED at inspection; none was resumed or modified.

| Name | Runtime / resources | Network | Persistence | Tags / assessment |
|---|---|---|---|---|
| `solvex-enterprise-worker-executor` | Node 24, 1 vCPU, 2 GB RAM | deny-all | non-persistent | tagged `environment=production`, `purpose=enterprise-isolated-execution`; STOPPED, no snapshot. Its metadata and 8.251-second session do not prove a deployed worker or real stage execution. |
| `solvex-isolated-job-runner` | Node 22, 1 vCPU, 2 GB RAM | deny-all | persistent, snapshot exists | tagged `environment=nonprod`, `purpose=solvex-job-isolation`; STOPPED. It is a non-production isolation sandbox, not an independently deployed verifier. |
| `solvex-pr151-api-smoke` | Node 22, 2 vCPU, 4 GB RAM | allow-all | persistent | API smoke sandbox; not eligible as a hardened worker/verifier. |
| `indigo-spontaneous-chimpanzee-Chq45g` | Node 22, 2 vCPU, 4 GB RAM | allow-all | persistent | Generic sandbox; not eligible as a hardened worker/verifier. |

The two deny-all sandboxes are useful evidence that isolated microVM execution was previously exercised. They are not two production services:
- One is explicitly tagged production but is non-persistent, stopped and has no snapshot.
- The other is explicitly tagged non-production and has a snapshot, but is still a sandbox, not a separately deployed verifier service.
- No named sandbox identifies a verifier.
- No runtime identity, separate credential authority, independent verifier binary/image, health endpoint, dispatch subscription, or production lifecycle was proven from the metadata.
- The same Vercel project/team account owns both sandbox resources. MicroVM process isolation is not by itself proof of independent organizational or credential trust.

## Pricing and plan constraint

Both connected SolveX Vercel teams report the Hobby plan. Current Vercel public documentation states:
- Hobby is for personal/non-commercial use.
- Vercel Sandbox on Hobby has a 45-minute maximum uninterrupted session.
- Published Sandbox allowances list 5 hours/month of active CPU, 420 GB-hours of provisioned memory, 5,000 sandbox creations/month and 10 concurrent sandboxes; usage beyond included limits can incur charges on plans where overages are permitted, while Hobby has caps.
- Vercel Sandbox uses usage-based compute/memory/creation/transfer accounting; it is not an unlimited free always-on worker service.

References:
- https://vercel.com/pricing
- https://vercel.com/docs/plans/hobby
- https://vercel.com/sandbox
- https://vercel.com/kb/guide/vercel-sandbox-duration-and-persistence

The Vercel billing-charges endpoint returned `404 costs_not_found` for the inspected date range, so actual month-to-date sandbox usage/cost could not be independently confirmed through the connected integration. Do not interpret that response as proof of zero spend.

## Technical conclusion

Vercel Sandbox provides genuine Firecracker microVM isolation and is suitable for bounded, short-lived execution tasks. The existing Full-Build project already has two deny-all named sandbox records, one previously tagged for isolated execution and one non-production job runner.

However, the existing state does **not** satisfy the owner's production requirement:
1. The two existing sandboxes are not independently deployed long-running worker and verifier services.
2. The verifier role is absent.
3. The production-tagged sandbox is non-persistent and stopped.
4. The persistent deny-all sandbox is tagged non-production.
5. No distinct worker/verifier runtime identities or scoped credential values are proven.
6. The Hobby plan is not an acceptable basis for a commercial/enterprise production service under Vercel's stated plan terms.
7. The Hobby sandbox session ceiling and usage caps are unsuitable as a claim of always-on worker availability.
8. Actual current billing usage could not be queried through the integration.

**Disposition: NO-GO for production worker/verifier deployment on the current Hobby plan.** Existing microVMs may remain as non-production test infrastructure, subject to usage limits. Do not resume, reconfigure, delete, or repurpose them under this inspection authorization.

## Recommended next architecture decision

Preserve the no-new-paid-resources rule and keep production dispatch/release BLOCKED. Continue source-level integration work only:
- Keep the control plane responsible for signed dispatch, tenant/job binding, replay protection and evidence persistence.
- Treat each worker microVM as short-lived, deny-all, no-production-secrets execution, with immutable image digest and an external supervisor for hard timeout.
- Run an independently built verifier in a separate microVM/session with a distinct identity and credential value; it must recompute evidence rather than trust worker receipts.
- Use only existing free/non-commercial test allowances for non-production tests; never claim this makes the Hobby account eligible for enterprise production.
- Reassess hosting only if an existing already-entitled non-commercial or no-additional-cost execution environment can be proven to satisfy the runtime, credential, isolation, usage and plan terms. No plan change or new paid resource is authorized.

## Explicit non-claims

This inspection does not establish:
- production worker deployment or production verifier deployment;
- distinct production worker/verifier credentials;
- signing-key custody or production signing;
- actual execution of the 21 real enterprise stages;
- artifact integrity/restore proof;
- incident tabletop completion;
- branch protection;
- zero current or future Vercel usage charges.
