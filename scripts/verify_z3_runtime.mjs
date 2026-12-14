import { init, killThreads } from "z3-solver";

const { Context, em } = await init();
try {
  const context = new Context("solvex_enterprise_worker_runtime_probe");
  const solver = new context.Solver();
  await solver.fromString(`
(declare-const x Int)
(assert (> x 0))
(assert (< x 0))
(check-sat)
`);
  const result = await solver.check();
  if (result !== "unsat") {
    throw new Error(`Z3 runtime probe expected unsat, received ${String(result)}`);
  }
  process.stdout.write("SOLVEX_Z3_NODE_RUNTIME=PASS solver=Z3 result=unsat\n");
} finally {
  await killThreads(em);
}
