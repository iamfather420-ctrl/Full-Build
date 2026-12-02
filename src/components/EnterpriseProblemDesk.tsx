import React, { useEffect, useMemo, useState } from "react";
import { AlertTriangle, ArrowRight, CheckCircle2, FileText, Loader2, RefreshCw, ShieldCheck } from "lucide-react";
import type { UserContext } from "../auth/AuthService";

interface ProblemRecord {
  id: string;
  title: string;
  description: string;
  industry: string;
  constraints: string[];
  status: string;
  created_at: string;
}

interface ProposalRecord {
  title: string;
  solution_type: string;
  primary_key: string;
  secondary_key: string;
  directive: string;
  rationale: string;
  execution_path: string[];
  status: "DRAFT_UNVERIFIED";
  evidence_status: "HYPOTHESIS_ONLY";
  validation_required: string[];
  input_sha256: string;
  proposal_sha256: string;
}

interface ApiEnvelope {
  state?: string;
  message?: string;
  problem?: ProblemRecord;
  problems?: ProblemRecord[];
  job?: { id: string; status: string };
  proposal?: ProposalRecord;
  database?: { connected?: boolean };
  worker?: { configured?: boolean };
  capabilities?: Record<string, string>;
}

async function enterpriseRequest(path: string, init: RequestInit = {}): Promise<ApiEnvelope> {
  const response = await fetch(\`/api/enterprise\${path}\`, {
    ...init,
    credentials: "include",
    headers: {
      "content-type": "application/json",
      ...(init.headers ?? {}),
    },
  });
  const payload = await response.json().catch(() => ({})) as ApiEnvelope;
  if (!response.ok) {
    throw new Error(payload.message || payload.state || \`Enterprise request failed (HTTP \${response.status}).\`);
  }
  return payload;
}

export function EnterpriseProblemDesk({ currentUser }: { currentUser: UserContext }) {
  const [problems, setProblems] = useState<ProblemRecord[]>([]);
  const [selectedProblemId, setSelectedProblemId] = useState("");
  const [jobId, setJobId] = useState("");
  const [proposal, setProposal] = useState<ProposalRecord | null>(null);
  const [databaseReady, setDatabaseReady] = useState<boolean | null>(null);
  const [workerConfigured, setWorkerConfigured] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [industry, setIndustry] = useState("");
  const [constraints, setConstraints] = useState("");

  const selectedProblem = useMemo(
    () => problems.find(problem => problem.id === selectedProblemId) ?? null,
    [problems, selectedProblemId],
  );
  const canReview = ["OWNER", "ADMIN"].includes(String(currentUser.role).toUpperCase());

  async function refresh() {
    setBusy(true);
    setError("");
    try {
      const [ready, list] = await Promise.all([
        enterpriseRequest("/readyz"),
        enterpriseRequest("/problems?limit=50"),
      ]);
      setDatabaseReady(ready.database?.connected === true);
      setWorkerConfigured(ready.worker?.configured === true);
      setProblems(list.problems ?? []);
      if (selectedProblemId && !(list.problems ?? []).some(problem => problem.id === selectedProblemId)) {
        setSelectedProblemId("");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load tenant problem records.");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => { void refresh(); }, []);

  async function submitProblem(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const payload = await enterpriseRequest("/problems", {
        method: "POST",
        body: JSON.stringify({
          title,
          description,
          industry,
          constraints: constraints.split(/\r?\n/).map(value => value.trim()).filter(Boolean),
        }),
      });
      if (!payload.problem?.id) throw new Error("The API did not confirm a persisted problem record.");
      setProblems(current => [payload.problem!, ...current.filter(item => item.id !== payload.problem!.id)]);
      setSelectedProblemId(payload.problem.id);
      setJobId("");
      setProposal(null);
      setTitle("");
      setDescription("");
      setIndustry("");
      setConstraints("");
      setNotice("Problem persisted. Human review is required before a solution job can be queued.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Problem submission was not confirmed.");
    } finally {
      setBusy(false);
    }
  }

  async function approveProblem() {
    if (!selectedProblem) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await enterpriseRequest(\`/problems/\${selectedProblem.id}/review\`, {
        method: "POST",
        body: JSON.stringify({
          decision: "ACCEPT_FOR_ANALYSIS",
          notes: "OWNER/ADMIN approved for tenant-scoped Tether-Bubble proposal generation.",
        }),
      });
      setNotice("Human review recorded. The problem is now eligible for explicit solution-job creation.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Human review was not confirmed.");
    } finally {
      setBusy(false);
    }
  }

  async function queueJob() {
    if (!selectedProblem) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const payload = await enterpriseRequest(\`/problems/\${selectedProblem.id}/solution-jobs\`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      if (!payload.job?.id) throw new Error("The API did not confirm a persisted solution job.");
      setJobId(payload.job.id);
      setProposal(null);
      setNotice(\`Solution job queued: \${payload.job.id}. You can now generate its proposal draft.\`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Solution job was not confirmed.");
    } finally {
      setBusy(false);
    }
  }

  async function generateProposal() {
    if (!jobId) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const payload = await enterpriseRequest(\`/solution-jobs/\${jobId}/proposal\`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      if (!payload.proposal) throw new Error("The API did not return a persisted proposal.");
      setProposal(payload.proposal);
      setNotice("Proposal generated and saved for this tenant. It remains an unverified draft.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Proposal generation was not confirmed.");
    } finally {
      setBusy(false);
    }
  }

  async function reloadProposal() {
    if (!jobId) return;
    setBusy(true);
    setError("");
    try {
      const payload = await enterpriseRequest(\`/solution-jobs/\${jobId}/proposal\`);
      setProposal(payload.proposal ?? null);
      setNotice("Saved tenant proposal loaded.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Saved proposal could not be loaded.");
    } finally {
      setBusy(false);
    }
  }

  async function selectProblem(problem: ProblemRecord) {
    setSelectedProblemId(problem.id);
    setJobId("");
    setProposal(null);
    setError("");
    try {
      const existing = await enterpriseRequest(`/problems/${problem.id}/solution-job`);
      if (!existing.job?.id) return;
      setJobId(existing.job.id);
      try {
        const saved = await enterpriseRequest(`/solution-jobs/${existing.job.id}/proposal`);
        setProposal(saved.proposal ?? null);
      } catch (cause) {
        if (!(cause instanceof Error) || cause.message !== "SOLUTION_PROPOSAL_NOT_FOUND") {
          setError(cause instanceof Error ? cause.message : "Saved proposal could not be loaded.");
        }
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Existing solution job could not be loaded.");
    }
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="mb-2 flex items-center gap-2 text-cyan-300">
              <ShieldCheck className="h-5 w-5" />
              <span className="text-xs font-semibold uppercase tracking-[0.18em]">SolveX B2B • Problem-to-Proposal</span>
            </div>
            <h2 className="text-2xl font-bold text-white">Enterprise Problem Desk</h2>
            <p className="mt-2 max-w-3xl text-sm text-slate-400">
              Submit a tenant-owned problem, record an explicit OWNER/ADMIN review, queue it, and generate a Tether-Bubble proposal draft using the existing kernel.
            </p>
          </div>
          <button onClick={() => void refresh()} disabled={busy} className="inline-flex items-center gap-2 rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-200 hover:bg-slate-800 disabled:opacity-50">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
            Refresh
          </button>
        </div>
        <div className="mt-5 grid gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
            <div className="text-[10px] uppercase tracking-wider text-slate-500">Tenant</div>
            <div className="mt-1 truncate text-sm font-semibold text-slate-200">{currentUser.tenant_id}</div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
            <div className="text-[10px] uppercase tracking-wider text-slate-500">Enterprise database</div>
            <div className={\`mt-1 text-sm font-semibold \${databaseReady === true ? "text-emerald-300" : databaseReady === false ? "text-rose-300" : "text-slate-400"}\`}>
              {databaseReady === true ? "Connected" : databaseReady === false ? "Not ready" : "Checking"}
            </div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
            <div className="text-[10px] uppercase tracking-wider text-slate-500">Isolated worker</div>
            <div className={\`mt-1 text-sm font-semibold \${workerConfigured === true ? "text-emerald-300" : workerConfigured === false ? "text-amber-300" : "text-slate-400"}\`}>
              {workerConfigured === true ? "Configured" : workerConfigured === false ? "Not configured" : "Checking"}
            </div>
          </div>
        </div>
        {workerConfigured === false && (
          <p className="mt-3 text-xs text-amber-300">
            The deterministic proposal draft can run without the isolated worker. The separate 21-stage execution and independent-verification release gates remain closed.
          </p>
        )}
      </div>

      {error && <div className="rounded-xl border border-rose-800 bg-rose-950/30 p-3 text-sm text-rose-200">{error}</div>}
      {notice && <div className="rounded-xl border border-emerald-800 bg-emerald-950/20 p-3 text-sm text-emerald-200">{notice}</div>}

      <div className="grid gap-6 lg:grid-cols-[1.1fr_0.9fr]">
        <section className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/50 p-5">
          <h3 className="flex items-center gap-2 text-lg font-semibold text-white"><FileText className="h-4 w-4 text-cyan-300" /> Submit a problem</h3>
          <form onSubmit={submitProblem} className="space-y-3">
            <label className="block text-xs text-slate-400">Problem title
              <input value={title} onChange={event => setTitle(event.target.value)} maxLength={160} required className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-cyan-500" />
            </label>
            <label className="block text-xs text-slate-400">Industry
              <input value={industry} onChange={event => setIndustry(event.target.value)} maxLength={120} required className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-cyan-500" />
            </label>
            <label className="block text-xs text-slate-400">Problem description
              <textarea value={description} onChange={event => setDescription(event.target.value)} minLength={20} maxLength={20000} rows={5} required className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-cyan-500" />
            </label>
            <label className="block text-xs text-slate-400">Constraints (one per line)
              <textarea value={constraints} onChange={event => setConstraints(event.target.value)} rows={3} placeholder="Budget, privacy, timing, technology, compliance..." className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-cyan-500" />
            </label>
            <button type="submit" disabled={busy || !databaseReady} className="inline-flex items-center gap-2 rounded-lg bg-cyan-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-cyan-500 disabled:cursor-not-allowed disabled:opacity-50">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRight className="h-4 w-4" />}
              Persist problem
            </button>
          </form>
        </section>

        <section className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/50 p-5">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-lg font-semibold text-white">Tenant problem queue</h3>
            <span className="rounded-full border border-slate-700 px-2 py-1 text-[10px] text-slate-400">{problems.length} records</span>
          </div>
          <div className="max-h-[28rem] space-y-2 overflow-y-auto">
            {problems.length === 0 && <p className="rounded-lg border border-dashed border-slate-700 p-4 text-sm text-slate-500">No problem submissions are visible for this tenant.</p>}
            {problems.map(problem => (
              <button key={problem.id} onClick={() => void selectProblem(problem)} className={\`w-full rounded-xl border p-3 text-left transition \${selectedProblemId === problem.id ? "border-cyan-500 bg-cyan-950/20" : "border-slate-800 bg-slate-950/60 hover:border-slate-600"}\`}>
                <div className="flex items-start justify-between gap-3">
                  <span className="text-sm font-semibold text-slate-100">{problem.title}</span>
                  <span className="shrink-0 rounded-md bg-slate-800 px-2 py-1 text-[10px] text-slate-300">{problem.status}</span>
                </div>
                <p className="mt-1 line-clamp-2 text-xs text-slate-500">{problem.description}</p>
                <div className="mt-2 text-[10px] text-slate-600">{problem.industry} • {new Date(problem.created_at).toLocaleString()}</div>
              </button>
            ))}
          </div>
          {selectedProblem && (
            <div className="space-y-2 border-t border-slate-800 pt-4">
              <div className="text-xs font-semibold text-slate-300">Selected: {selectedProblem.title}</div>
              {canReview ? (
                <div className="flex flex-wrap gap-2">
                  <button onClick={() => void approveProblem()} disabled={busy} className="rounded-lg border border-amber-700 px-3 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-950/30 disabled:opacity-50">Approve for analysis</button>
                  <button onClick={() => void queueJob()} disabled={busy} className="rounded-lg border border-cyan-700 px-3 py-2 text-xs font-semibold text-cyan-200 hover:bg-cyan-950/30 disabled:opacity-50">Create solution job</button>
                </div>
              ) : (
                <p className="text-xs text-slate-500">OWNER/ADMIN review authority is required to approve and queue this problem.</p>
              )}
            </div>
          )}
        </section>
      </div>

      {jobId && (
        <section className="space-y-4 rounded-2xl border border-cyan-900/60 bg-slate-900/60 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-lg font-semibold text-white">Solution proposal</h3>
              <p className="mt-1 break-all text-[10px] text-slate-500">Job ID: {jobId}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button onClick={() => void generateProposal()} disabled={busy} className="rounded-lg bg-cyan-600 px-3 py-2 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-50">Generate draft</button>
              <button onClick={() => void reloadProposal()} disabled={busy} className="rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-200 hover:bg-slate-800 disabled:opacity-50">Load saved draft</button>
            </div>
          </div>
          {proposal ? (
            <>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="rounded-md border border-amber-700 bg-amber-950/30 px-2 py-1 font-semibold text-amber-200">{proposal.status}</span>
                <span className="rounded-md border border-slate-700 px-2 py-1 text-slate-300">{proposal.evidence_status}</span>
              </div>
              <h4 className="text-base font-semibold text-white">{proposal.title}</h4>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
                  <div className="text-[10px] uppercase tracking-wider text-slate-500">Primary framework</div>
                  <div className="mt-1 text-sm font-semibold text-cyan-200">{proposal.primary_key}</div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
                  <div className="text-[10px] uppercase tracking-wider text-slate-500">Complementary framework</div>
                  <div className="mt-1 text-sm font-semibold text-cyan-200">{proposal.secondary_key}</div>
                </div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4">
                <div className="mb-2 text-xs font-semibold text-slate-300">Synthesis directive</div>
                <pre className="whitespace-pre-wrap text-xs leading-relaxed text-slate-200">{proposal.directive}</pre>
              </div>
              <p className="text-xs leading-relaxed text-slate-400">{proposal.rationale}</p>
              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4">
                <div className="mb-2 text-xs font-semibold text-slate-300">Required validation before treating as a solution</div>
                <ol className="list-decimal space-y-1 pl-5 text-xs text-slate-400">
                  {proposal.validation_required.map((item, index) => <li key={index}>{item}</li>)}
                </ol>
              </div>
              <div className="break-all text-[10px] text-slate-600">Input SHA-256: {proposal.input_sha256}<br />Proposal SHA-256: {proposal.proposal_sha256}</div>
              <div className="flex items-center gap-2 rounded-lg border border-amber-900/70 bg-amber-950/20 p-3 text-xs text-amber-200">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                This is a deterministic proposal draft, not independently verified evidence or an authorized customer release.
              </div>
            </>
          ) : (
            <p className="text-sm text-slate-500">No proposal loaded for this job yet. Generate a draft or load its saved proposal.</p>
          )}
        </section>
      )}

      <div className="flex items-start gap-2 rounded-xl border border-slate-800 bg-slate-950/50 p-4 text-xs text-slate-500">
        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
        Problem records and proposal drafts are tenant-scoped. This desk does not activate the isolated worker, independent verifier, marketplace publication, deployment, or payments.
      </div>
    </div>
  );
}
