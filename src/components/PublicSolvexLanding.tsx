import React from 'react';

export function PublicSolvexLanding() {
  return (
    <main className="min-h-screen bg-[#030817] text-white">
      <header className="mx-auto flex max-w-7xl items-center justify-between px-5 py-5">
        <a href="/solvex" className="text-xl font-black tracking-[0.18em] text-white">SOLVEX</a>
        <a href="/workspace" className="rounded-lg border border-cyan-400/50 px-4 py-2 text-sm font-semibold text-cyan-100 hover:bg-cyan-400/10">Open workspace</a>
      </header>
      <section className="mx-auto max-w-7xl px-4 pb-12 pt-4 sm:px-6">
        <div className="overflow-hidden rounded-2xl border border-cyan-500/30 bg-gradient-to-br from-slate-950 via-[#071b35] to-[#030817] px-6 py-16 text-center shadow-[0_0_70px_rgba(14,165,233,0.12)] sm:px-12 sm:py-24">
          <p className="text-xs font-semibold uppercase tracking-[0.4em] text-cyan-300">SOLVEX</p>
          <p className="mt-5 text-sm font-semibold uppercase tracking-[0.28em] text-slate-300">Infinite Space</p>
          <h1 className="mt-3 text-4xl font-black tracking-tight sm:text-6xl">Solution Engine</h1>
          <p className="mx-auto mt-6 max-w-2xl text-base leading-7 text-slate-300 sm:text-lg">The ultimate solution. Without limits.</p>
        </div>
        <div className="mx-auto max-w-4xl py-12 text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.35em] text-cyan-300">Enterprise problem solving</p>
          <p className="mx-auto mt-5 max-w-3xl text-base leading-7 text-slate-300 sm:text-lg">
            Bring a real enterprise problem. SOLVEX works toward a factual solution, supported by evidence and proof, with just-in-time software tailored to the customer’s business.
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <a href="/solve" className="inline-flex rounded-xl bg-cyan-500 px-7 py-3 font-bold text-slate-950 transition hover:bg-cyan-300">Solve a business problem</a>
            <a href="/workspace" className="inline-flex rounded-xl border border-cyan-400/50 px-7 py-3 font-bold text-cyan-100 transition hover:bg-cyan-400/10">Enter the SOLVEX workspace</a>
          </div>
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
          <p className="mt-3 text-sm text-slate-400">An alternate naming concept, kept separate from the definition of the SOLVEX product.</p>
        </details>
      </section>
      <footer className="border-t border-slate-800 px-5 py-6 text-center text-xs text-slate-500">SOLVEX · uarefake.com · Infinite Space Solution Engine</footer>
    </main>
  );
}
