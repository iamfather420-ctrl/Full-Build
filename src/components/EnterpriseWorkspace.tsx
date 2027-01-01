import React, { useCallback, useEffect, useState } from "react";
import { classifyEnterpriseSession, isVerifiedEnterpriseSession } from "./enterpriseSession.js";

type EnterpriseSession = {
  state: string;
  user_id: string;
  tenant_id: string;
  role: "OWNER" | "ADMIN" | "VERIFIER" | "CUSTOMER" | string;
  capabilities?: Record<string, string>;
};

type EnterpriseProblem = {
  id: string;
  title: string;
  description: string;
  industry: string;
  constraints: string[];
  status: "RECEIVED" | "QUEUED" | "IN_REVIEW" | "BLOCKED" | "CLOSED" | string;
  created_at: string;
  solution_job_id?: string | null;
  solution_job_status?: string | null;
};

type ApiPayload = Record<string, unknown>;

async function readPayload(response: Response): Promise<ApiPayload> {
  let payload: ApiPayload = {};
  try {
    const value: unknown = await response.json();
    if (value && typeof value === "object" && !Array.isArray(value)) payload = value as ApiPayload;
  } catch {
    // The caller receives a stable fallback message for non-JSON responses.
  }
  if (!response.ok) {
    const message = typeof payload.message === "string" ? payload.message
      : typeof payload.error === "string" ? payload.error
      : typeof payload.state === "string" ? payload.state
      : `Request failed with HTTP ${response.status}.`;
    throw new Error(message);
  }
  return payload;
}

export function EnterpriseWorkspace() {
  const pathname = window.location.pathname;
  const mode: "solve" | "workspace" = pathname === "/solve" ? "solve" : "workspace";
  const loginHref = `/api/login?returnTo=${encodeURIComponent(pathname)}`;
  const [authState, setAuthState] = useState<"checking" | "signed-out" | "signed-in" | "error">("checking");
  const [session, setSession] = useState<EnterpriseSession | null>(null);
  const [problems, setProblems] = useState<EnterpriseProblem[]>([]);
  const [jobDetails, setJobDetails] = useState<Record<string, ApiPayload>>({});
  const [readiness, setReadiness] = useState<ApiPayload | null>(null);
  const [workerReadiness, setWorkerReadiness] = useState<ApiPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [busyProblemId, setBusyProblemId] = useState("");
  const [guestGrantBusyJobId, setGuestGrantBusyJobId] = useState("");
  const [guestGrantResults, setGuestGrantResults] = useState<Record<string, ApiPayload>>({});
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [title, setTitle] = useState("");
  const [industry, setIndustry] = useState("");
  const [description, setDescription] = useState("");
  const [constraintsText, setConstraintsText] = useState("");
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});

  const loadWorkspace = useCallback(async () => {
    setLoading(true); setError(""); setAuthState("checking");
    try {
      const sessionResponse = await fetch("/api/enterprise/session", {
        // Kinetic is a Render free service and may need to wake from sleep.
        // Keep the browser from aborting the first authenticated-session probe
        // before the upstream service has had time to become available.
        credentials: "include", cache: "no-store", signal: AbortSignal.timeout(70_000),
      });
      let sessionPayload: unknown = null;
      try { sessionPayload = await sessionResponse.json(); } catch { /* invalid body fails closed */ }
      const classification = classifyEnterpriseSession(sessionResponse.status, sessionPayload);
      if (classification === "signed-out") {
        setAuthState("signed-out"); setSession(null); setProblems([]); return;
      }
      if (classification !== "signed-in" || !isVerifiedEnterpriseSession(sessionPayload)) {
        throw new Error(sessionResponse.status === 404
          ? "Enterprise session route is unavailable (HTTP 404)."
          : sessionResponse.status >= 500
            ? "The enterprise authentication service is unavailable. Retry shortly."
            : "The server did not return an authoritative verified tenant session.");
      }
      const nextSession = sessionPayload as EnterpriseSession;
      setSession(nextSession); setAuthState("signed-in");
      const [problemResponse, readinessResponse] = await Promise.all([
        fetch("/api/enterprise/problems?limit=50", { credentials: "include", cache: "no-store", signal: AbortSignal.timeout(12_000) }),
        fetch("/api/enterprise/readyz", { credentials: "include", cache: "no-store", signal: AbortSignal.timeout(12_000) }),
      ]);
      const problemPayload = await readPayload(problemResponse);
      const nextProblems = Array.isArray(problemPayload.problems) ? problemPayload.problems as EnterpriseProblem[] : [];
      setProblems(nextProblems);
      const detailEntries = await Promise.all(nextProblems.filter(problem => problem.solution_job_id).map(async problem => {
        const jobId = problem.solution_job_id as string;
        try {
          const detailResponse = await fetch(`/api/enterprise/problems/${encodeURIComponent(problem.id)}/solution-jobs/${encodeURIComponent(jobId)}`, {
            credentials: "include", cache: "no-store", signal: AbortSignal.timeout(12_000),
          });
          const detail = await readPayload(detailResponse);
          return [jobId, (detail.job && typeof detail.job === "object" ? detail.job : {}) as ApiPayload] as const;
        } catch {
          return [jobId, { readback_state: "NOT_AVAILABLE" }] as const;
        }
      }));
      setJobDetails(Object.fromEntries(detailEntries));
      if (readinessResponse.ok) setReadiness(await readinessResponse.json() as ApiPayload);
      else setReadiness(null);
      if (mode === "workspace" && (nextSession.role === "OWNER" || nextSession.role === "ADMIN")) {
        const workerResponse = await fetch("/api/enterprise/worker/readiness", {
          credentials: "include", cache: "no-store", signal: AbortSignal.timeout(12_000),
        });
        if (workerResponse.ok) {
          const workerPayload = await workerResponse.json() as ApiPayload;
          setWorkerReadiness(workerPayload.worker && typeof workerPayload.worker === "object"
            ? workerPayload.worker as ApiPayload
            : { status: "BLOCKED", state: "WORKER_READINESS_UNAVAILABLE" });
        } else setWorkerReadiness({ status: "BLOCKED", state: "WORKER_READINESS_UNAVAILABLE" });
      } else setWorkerReadiness(null);
    } catch (loadError) {
      setAuthState("error"); setSession(null); setProblems([]);
      setError(loadError instanceof Error ? loadError.message : "The SOLVEX workspace could not be loaded.");
    } finally { setLoading(false); }
  }, []);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const isReviewer = session?.role === "OWNER" || session?.role === "ADMIN";

  const submitProblem = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true); setError(""); setNotice("");
    const constraints = constraintsText.split("\n").map(item => item.trim()).filter(Boolean);
    if (constraints.length > 40 || constraints.some(item => item.length > 300)) {
      setError("Enter no more than 40 constraints, with each constraint limited to 300 characters.");
      setBusy(false);
      return;
    }
    try {
      const response = await fetch("/api/enterprise/problems", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title, industry, description, constraints }),
      });
      const payload = await readPayload(response);
      setTitle(""); setIndustry(""); setDescription(""); setConstraintsText("");
      setNotice("Problem securely recorded and awaiting authorized human review. Solution generation has not started.");
      if (payload.state !== "PERSISTED_PENDING_REVIEW") {
        setNotice(typeof payload.state === "string" ? payload.state : "Submission accepted.");
      }
      await loadWorkspace();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Problem submission was not confirmed.");
    } finally {
      setBusy(false);
    }
  };

  const acceptProblem = async (problemId: string) => {
    setBusyProblemId(problemId); setError(""); setNotice("");
    try {
      const response = await fetch(`/api/enterprise/problems/${encodeURIComponent(problemId)}/review`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision: "ACCEPT_FOR_ANALYSIS", notes: reviewNotes[problemId] ?? "" }),
      });
      await readPayload(response);
      setNotice("Human review recorded. The problem is now eligible for an explicit solution-job queue action.");
      await loadWorkspace();
    } catch (reviewError) {
      setError(reviewError instanceof Error ? reviewError.message : "The review was not confirmed.");
    } finally {
      setBusyProblemId("");
    }
  };

  const queueSolution = async (problemId: string) => {
    if (workerReadiness?.status !== "CONFIGURED") {
      setError("Solution job not queued: the isolated worker has not reported configured dispatch trust.");
      return;
    }
    setBusyProblemId(problemId); setError(""); setNotice("");
    try {
      const response = await fetch(`/api/enterprise/problems/${encodeURIComponent(problemId)}/solution-jobs`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      });
      const payload = await readPayload(response);
      const job = payload.job as Record<string, unknown> | undefined;
      const stages = typeof payload.pipeline_stages_initialized === "number" ? payload.pipeline_stages_initialized : 0;
      setNotice(`Solution job ${typeof job?.id === "string" ? job.id : "created"} queued; ${stages} pipeline stage records initialized. This is not a completed or verified solution.`);
      await loadWorkspace();
    } catch (queueError) {
      setError(queueError instanceof Error ? queueError.message : "The solution job was not confirmed.");
    } finally {
      setBusyProblemId("");
    }
  };

  const authorizeGuestTest = async (jobId: string) => {
    setGuestGrantBusyJobId(jobId); setError(""); setNotice("");
    try {
      const response = await fetch("/api/enterprise/guest-grants", {
        method: "POST", credentials: "include", headers: { "content-type": "application/json" },
        body: JSON.stringify({ solutionJobId: jobId, maxRuns: 3, expiresInSeconds: 900 }),
      });
      const payload = await readPayload(response);
      setGuestGrantResults(current => ({ ...current, [jobId]: payload }));
      setNotice("Customer-owned guest testing is authorized for this exact job artifact. Independent verification and release remain blocked.");
    } catch (grantError) {
      setError(grantError instanceof Error ? grantError.message : "The customer guest-test grant was not confirmed.");
    } finally {
      setGuestGrantBusyJobId("");
    }
  };

  const copyGuestToken = async (token: string) => {
    try {
      await navigator.clipboard.writeText(token);
      setNotice("The one-time guest redemption token was copied. Treat it as a short-lived capability and share it only with the intended tester.");
    } catch {
      setError("The token could not be copied automatically. Select and copy it from the field.");
    }
  };

  return (
    <main className="min-h-screen bg-slate-950 text-slate-100 px-4 py-6 sm:px-8">
      <div className="mx-auto max-w-6xl">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-5">
          <a href="/" className="text-xl font-black tracking-[0.18em] text-white">SOLVEX</a>
          <nav className="flex flex-wrap items-center gap-4 text-sm">
            <a href="/solve" className={mode === "solve" ? "text-cyan-300 font-semibold" : "text-slate-400 hover:text-white"}>Solve</a>
            <a href="/workspace" className={mode === "workspace" ? "text-cyan-300 font-semibold" : "text-slate-400 hover:text-white"}>Workspace</a>
            {authState === "signed-in" && <a href="/api/logout" className="text-slate-400 hover:text-white">Sign out</a>}
          </nav>
        </header>

        {authState === "checking" ? (
          <section className="py-16 text-center">
            <p className="text-cyan-300">Checking your verified SOLVEX session…</p>
          </section>
        ) : authState === "error" ? (
          <section className="mx-auto mt-14 max-w-xl rounded-2xl border border-amber-800 bg-slate-900 p-8 text-center">
            <h1 className="text-2xl font-bold">Unable to verify your session</h1>
            <p role="alert" className="mt-3 text-sm text-amber-200">{error || "The session check did not complete."}</p>
            <button onClick={() => void loadWorkspace()} className="mt-6 rounded-lg bg-cyan-600 px-6 py-3 font-semibold text-white">Retry session check</button>
          </section>
        ) : authState === "signed-out" ? (
          <section className="mx-auto mt-14 max-w-xl rounded-2xl border border-slate-800 bg-slate-900 p-8 text-center">
            <p className="text-xs uppercase tracking-[0.22em] text-cyan-300">Verified business access</p>
            <h1 className="mt-3 text-3xl font-bold">Sign in to {mode === "solve" ? "solve a business problem" : "your workspace"}</h1>
            <p className="mt-4 text-sm leading-6 text-slate-400">Continue with Google or your SOLVEX email and password. Your verified identity and active business membership are checked before access is granted.</p>
            <a href={loginHref} className="mt-7 inline-flex rounded-lg bg-cyan-600 px-6 py-3 font-semibold text-white hover:bg-cyan-500">Continue to secure sign-in</a>
          </section>
        ) : (
          <>
            <section className="flex flex-wrap items-end justify-between gap-4 py-8">
              <div>
                <p className="text-xs uppercase tracking-[0.25em] text-cyan-300">Infinite Space Solution Engine</p>
                <h1 className="mt-2 text-3xl font-bold">{mode === "solve" ? "Submit a real business problem" : "Business workspace"}</h1>
                <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-400">
                  {mode === "solve"
                    ? "Describe the real enterprise problem and its constraints. SOLVEX records it for review before a solution job can be authorized."
                    : "Review tenant-scoped problem submissions, record human decisions, and explicitly queue authorized solution jobs."}
                </p>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-900 px-4 py-3 text-xs text-slate-400">
                <div>Role: <span className="font-semibold text-cyan-200">{session?.role ?? "unknown"}</span></div>
                <div className="mt-1">Tenant: <span className="font-mono text-slate-300">{session?.tenant_id ?? "unavailable"}</span></div>
                <div className="mt-1">Enterprise database: <span className={readiness?.status === "ready" ? "text-emerald-300" : "text-amber-300"}>{typeof readiness?.status === "string" ? readiness.status.toUpperCase() : "CHECKING"}</span></div>
                {readiness?.status === "not_ready" && typeof readiness.reason === "string" && <div className="mt-1 max-w-xs text-[10px] text-amber-300">{readiness.reason}</div>}
                {isReviewer && <div className="mt-1">Worker: <span className={workerReadiness?.status === "CONFIGURED" ? "text-emerald-300" : "text-amber-300"}>{typeof workerReadiness?.status === "string" ? workerReadiness.status : "CHECKING"}</span></div>}
                {isReviewer && typeof workerReadiness?.readiness === "string" && <div className="mt-1">Execution: <span className="text-amber-300">{workerReadiness.readiness}</span></div>}
                {isReviewer && Array.isArray(workerReadiness?.missing) && workerReadiness.missing.length > 0 && <div className="mt-2 max-w-xs text-[10px] leading-4 text-amber-300">Missing worker trust settings: {workerReadiness.missing.join(", ")}</div>}
                {isReviewer && typeof workerReadiness?.state === "string" && workerReadiness.status !== "CONFIGURED" && <div className="mt-1 max-w-xs text-[10px] text-amber-300">{workerReadiness.state}</div>}
              </div>
            </section>

            {error && <p role="alert" className="mb-5 rounded-lg border border-rose-800 bg-rose-950/40 p-3 text-sm text-rose-200">{error}</p>}
            {notice && <p role="status" className="mb-5 rounded-lg border border-cyan-800 bg-cyan-950/40 p-3 text-sm text-cyan-200">{notice}</p>}

            {mode === "solve" ? (
              <section className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
                <form onSubmit={submitProblem} className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900 p-6">
                  <label className="block text-sm text-slate-300">Problem title
                    <input required maxLength={160} value={title} onChange={event => setTitle(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 p-3 text-white outline-none focus:border-cyan-500" placeholder="What business problem needs solving?" />
                  </label>
                  <label className="block text-sm text-slate-300">Industry
                    <input required maxLength={120} value={industry} onChange={event => setIndustry(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 p-3 text-white outline-none focus:border-cyan-500" placeholder="e.g. Manufacturing, logistics, financial services" />
                  </label>
                  <label className="block text-sm text-slate-300">Problem description
                    <textarea required minLength={20} maxLength={20000} rows={7} value={description} onChange={event => setDescription(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 p-3 text-white outline-none focus:border-cyan-500" placeholder="Describe the current situation, desired outcome, affected systems, and what has prevented a solution so far." />
                  </label>
                  <label className="block text-sm text-slate-300">Constraints (one per line)
                    <textarea maxLength={12000} rows={4} value={constraintsText} onChange={event => setConstraintsText(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 p-3 text-white outline-none focus:border-cyan-500" placeholder={"Budget, timeline, regulatory requirements, legacy systems, security boundaries…"} />
                  </label>
                  <button disabled={busy} className="w-full rounded-lg bg-cyan-600 px-5 py-3 font-semibold text-white hover:bg-cyan-500 disabled:opacity-50">{busy ? "Submitting…" : "Submit problem for review"}</button>
                </form>
                <aside className="h-fit rounded-2xl border border-slate-800 bg-slate-900 p-5 text-sm text-slate-400">
                  <h2 className="font-semibold text-white">What happens next</h2>
                  <ol className="mt-3 list-decimal space-y-2 pl-5 leading-6">
                    <li>Your submission is stored under your verified business tenant.</li>
                    <li>An authorized OWNER or ADMIN reviews it.</li>
                    <li>Only after acceptance can a separate solution job be queued.</li>
                    <li>Verification and release remain separate gates; a queued job is not proof of a completed solution.</li>
                  </ol>
                  <a href="/workspace" className="mt-5 inline-flex text-cyan-300 underline">View your workspace</a>
                </aside>
              </section>
            ) : (
              <section className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-xl font-semibold">Problem submissions</h2>
                  <div className="flex items-center gap-3">
                    <span className="text-xs text-slate-500">{problems.length} shown</span>
                    <button onClick={() => void loadWorkspace()} disabled={loading} className="rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-300 hover:border-cyan-600 disabled:opacity-50">Refresh</button>
                    <a href="/solve" className="rounded-lg bg-cyan-600 px-3 py-2 text-xs font-semibold text-white hover:bg-cyan-500">New problem</a>
                  </div>
                </div>
                {problems.length === 0 ? (
                  <div className="rounded-2xl border border-slate-800 bg-slate-900 p-8 text-center">
                    <p className="text-slate-300">No problem submissions yet.</p>
                    <a href="/solve" className="mt-4 inline-flex text-cyan-300 underline">Submit your first business problem</a>
                  </div>
                ) : problems.map(problem => (
                  <article key={problem.id} className="rounded-2xl border border-slate-800 bg-slate-900 p-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h3 className="text-lg font-semibold text-white">{problem.title}</h3>
                        <p className="mt-1 text-xs text-slate-500">{problem.industry} · {new Date(problem.created_at).toLocaleString()}</p>
                      </div>
                      <span className="rounded-full border border-slate-700 px-3 py-1 text-xs font-semibold text-cyan-200">{problem.status}</span>
                    </div>
                    <p className="mt-4 whitespace-pre-wrap text-sm leading-6 text-slate-300">{problem.description}</p>
                    {problem.constraints?.length > 0 && <ul className="mt-3 list-disc space-y-1 pl-5 text-xs text-slate-400">{problem.constraints.map((item, index) => <li key={index}>{item}</li>)}</ul>}
                    {problem.solution_job_id && (() => {
                      const detail = jobDetails[problem.solution_job_id] ?? {};
                      const stages = Array.isArray(detail.stages) ? detail.stages as Array<Record<string, unknown>> : [];
                      const firstEvidence = stages.find(stage => Number(stage.stage_number) === 1)?.customer_evidence;
                      const evidence = firstEvidence && typeof firstEvidence === "object" ? firstEvidence as Record<string, unknown> : {};
                      const solution = evidence.kinetic_solution && typeof evidence.kinetic_solution === "object"
                        ? evidence.kinetic_solution as Record<string, unknown> : null;
                      const kineticProblemId = typeof evidence.kinetic_problem_id === "string"
                        && /^PRB-[a-f0-9]{24}$/.test(evidence.kinetic_problem_id) ? evidence.kinetic_problem_id : null;
                      const jitArtifactDigest = typeof evidence.kinetic_jit_artifact_sha256 === "string"
                        && /^[a-f0-9]{64}$/.test(evidence.kinetic_jit_artifact_sha256) ? evidence.kinetic_jit_artifact_sha256 : null;
                      return <div className="mt-4 space-y-3 rounded-lg border border-cyan-900 bg-cyan-950/20 p-3 text-xs text-cyan-100">
                        <div>Solution job: {problem.solution_job_status ?? String(detail.status ?? "QUEUED")} · ID <span className="font-mono">{problem.solution_job_id}</span></div>
                        {stages.length > 0 ? <div className="space-y-1"><div className="font-semibold">Execution evidence</div>{stages.map(stage => <div key={String(stage.stage_number)} className="flex justify-between gap-3"><span>Stage {String(stage.stage_number)} · {String(stage.stage_name ?? "Pipeline stage")}</span><span>{String(stage.status ?? "UNKNOWN")}</span></div>)}</div> : <p className="text-slate-400">Worker stage receipts are not available yet. Refresh to check for updates.</p>}
                        {solution && <div className="rounded-md border border-slate-700 bg-slate-950 p-3"><div className="mb-2 font-semibold">Generated solution candidate</div><pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words text-[11px] text-slate-200">{JSON.stringify(solution, null, 2)}</pre></div>}
                        {typeof evidence.kinetic_solution_sha256 === "string" && <div className="break-all text-slate-400">Solution digest: {evidence.kinetic_solution_sha256}</div>}
                        {jitArtifactDigest && <div className="break-all text-slate-400">JIT validator source digest: {jitArtifactDigest}</div>}
                        {kineticProblemId && <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-cyan-800 bg-slate-950 p-3">
                          <div><div className="font-semibold text-cyan-200">JIT source reference</div><div className="mt-1 font-mono text-[11px] text-slate-400">{kineticProblemId}</div></div>
                          <a
                            href={`https://uarefake.space/?problemId=${encodeURIComponent(kineticProblemId)}`}
                            target="_blank"
                            rel="noreferrer"
                            className="rounded-md border border-cyan-700 px-3 py-2 text-xs font-semibold text-cyan-200 hover:bg-cyan-950"
                          >
                            Open protected terminal
                          </a>
                        </div>}
                        {(detail.status === "REVIEW_REQUIRED" || detail.status === "HUMAN_REVIEW_ACCEPTED") && (
                          <div className="rounded-md border border-emerald-900 bg-emerald-950/20 p-3">
                            <div className="font-semibold text-emerald-200">Customer-owned pre-verification testing</div>
                            <p className="mt-1 text-slate-300">Authorize a short-lived, bounded guest session for this persisted job artifact. The server derives the digest, private object key, tenant, and runtime policy; this does not authorize factual verification, purchase, publication, or release.</p>
                            <button onClick={() => void authorizeGuestTest(problem.solution_job_id as string)} disabled={guestGrantBusyJobId === problem.solution_job_id} className="mt-3 rounded-md bg-emerald-700 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-600 disabled:opacity-50">
                              {guestGrantBusyJobId === problem.solution_job_id ? "Authorizing…" : "Authorize guest test"}
                            </button>
                            {(() => {
                              const grant = guestGrantResults[problem.solution_job_id as string];
                              const token = typeof grant?.redemptionToken === "string" ? grant.redemptionToken : "";
                              const grantInfo = grant?.grant && typeof grant.grant === "object" ? grant.grant as ApiPayload : null;
                              return token ? <div className="mt-3 space-y-2 rounded-md border border-emerald-800 bg-slate-950 p-3">
                                <div className="text-xs font-semibold text-emerald-200">One-time guest redemption capability</div>
                                <div className="break-all rounded border border-slate-700 bg-slate-900 p-2 font-mono text-[11px] text-slate-300">{token}</div>
                                <div className="flex flex-wrap items-center gap-3">
                                  <button onClick={() => void copyGuestToken(token)} className="rounded border border-emerald-700 px-3 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-950">Copy token</button>
                                  <span className="text-[11px] text-slate-400">Expires {typeof grant.redemptionExpiresAt === "string" ? new Date(grant.redemptionExpiresAt).toLocaleString() : "shortly"}</span>
                                </div>
                                {grantInfo && <div className="break-all text-[11px] text-slate-500">Bound artifact digest: {String(grantInfo.artifactSha256 ?? "unavailable")}</div>}
                              </div> : null;
                            })()}
                          </div>
                        )}
                        <div className="text-amber-300">Independent factual verification, terminal testing, purchase, and production deployment remain separate and are not authorized by this result.</div>
                      </div>;
                    })()}
                    {isReviewer && !problem.solution_job_id && (problem.status === "RECEIVED" || problem.status === "IN_REVIEW") && (
                      <div className="mt-5 border-t border-slate-800 pt-4">
                        <label className="block text-xs text-slate-400">Review notes (optional)
                          <textarea rows={2} maxLength={2000} value={reviewNotes[problem.id] ?? ""} onChange={event => setReviewNotes(current => ({ ...current, [problem.id]: event.target.value }))} className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 p-3 text-sm text-white" />
                        </label>
                        <button onClick={() => void acceptProblem(problem.id)} disabled={busyProblemId === problem.id} className="mt-3 rounded-lg bg-cyan-700 px-4 py-2 text-sm font-semibold text-white hover:bg-cyan-600 disabled:opacity-50">{busyProblemId === problem.id ? "Recording review…" : "Accept for analysis"}</button>
                      </div>
                    )}
                    {isReviewer && !problem.solution_job_id && problem.status === "QUEUED" && (
                      <div className="mt-5 border-t border-slate-800 pt-4">
                        <p className="text-xs text-slate-400">Human acceptance is recorded. A solution job is a separate action; queueing does not mean the worker has executed or verified it.</p>
                        {workerReadiness?.status === "CONFIGURED" ? (
                          <button onClick={() => void queueSolution(problem.id)} disabled={busyProblemId === problem.id} className="mt-3 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-600 disabled:opacity-50">{busyProblemId === problem.id ? "Queueing…" : "Queue solution job"}</button>
                        ) : (
                          <p className="mt-3 text-xs text-amber-300">Queue blocked until the isolated worker reports configured dispatch trust.</p>
                        )}
                      </div>
                    )}
                  </article>
                ))}
              </section>
            )}
          </>
        )}
      </div>
    </main>
  );
}
