import React from 'react';

export function PublicSolvexLanding() {
  return (
    <main className="min-h-screen bg-[#030817] text-white">
      <header className="mx-auto flex max-w-7xl items-center justify-between px-5 py-5">
        <a href="/solvex" className="text-xl font-black tracking-[0.18em] text-white">SOLVEX</a>
        <a href="/api/login" className="rounded-lg border border-cyan-400/50 px-4 py-2 text-sm font-semibold text-cyan-100 hover:bg-cyan-400/10">Secure workspace sign in</a>
      </header>
      <section className="mx-auto max-w-7xl px-4 pb-12 pt-4 sm:px-6">
        <div className="overflow-hidden rounded-2xl border border-cyan-500/30 bg-slate-950 shadow-[0_0_70px_rgba(14,165,233,0.12)]">
          <img
            src="/brand/solvex-infinite-space-engine.webp"
            alt="SOLVEX — Infinite Space Solution Engine. The ultimate solution. Without limits."
            className="block h-auto w-full"
            fetchPriority="high"
          />
        </div>
        <div className="mx-auto max-w-4xl py-12 text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.35em] text-cyan-300">Enterprise problem solving</p>
          <h1 className="mt-4 text-3xl font-black tracking-tight sm:text-5xl">SOLVEX — Infinite Space Solution Engine</h1>
          <p className="mx-auto mt-5 max-w-3xl text-base leading-7 text-slate-300 sm:text-lg">
            Bring a real enterprise problem. SOLVEX works toward a factual solution, supported by evidence and proof, with just-in-time software tailored to the customer’s business.
          </p>
          <a href="/api/login" className="mt-8 inline-flex rounded-xl bg-cyan-500 px-7 py-3 font-bold text-slate-950 transition hover:bg-cyan-300">Enter the SOLVEX workspace</a>
        </div>
        <section className="grid gap-5 border-t border-slate-800 py-10 sm:grid-cols-3">
          <article className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
            <h2 className="font-bold text-cyan-200">Real problems</h2>
            <p className="mt-2 text-sm leading-6 text-slate-300">Start with the actual business problem and its operating constraints.</p>
          </article>
          <article className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
            <h2 className="font-bold text-cyan-200">Evidence and proof</h2>
            <p className="mt-2 text-sm leading-6 text-slate-300">Keep information, evidence, and proof distinct. Make the solution auditable.</p>
          </article>
          <article className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
            <h2 className="font-bold text-cyan-200">Just-in-time software</h2>
            <p className="mt-2 text-sm leading-6 text-slate-300">Shape software around the solution and the customer’s enterprise requirements.</p>
          </article>
        </section>
        <details className="mx-auto max-w-4xl border-t border-slate-800 py-7">
          <summary className="cursor-pointer text-sm font-semibold text-slate-300">View separate brand-expansion concept</summary>
          <p className="mt-3 text-sm text-slate-400">This is an alternate naming concept, not the definition of the SOLVEX product.</p>
          <img src="/brand/solvex-expansion-concept.webp" alt="Separate alternate SOLVEX brand-expansion concept" className="mt-4 h-auto w-full rounded-xl border border-slate-700" loading="lazy" />
        </details>
      </section>
      <footer className="border-t border-slate-800 px-5 py-6 text-center text-xs text-slate-500">SOLVEX · uarefake.com · Infinite Space Solution Engine</footer>
    </main>
  );
}
