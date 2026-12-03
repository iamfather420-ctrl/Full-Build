const baseUrl = process.env.SOLVEX_BASE_URL;
const token = process.env.SOLVEX_EXECUTION_TOKEN;
if (!baseUrl || !token) throw new Error("SOLVEX_BASE_URL and SOLVEX_EXECUTION_TOKEN are required");

const problem = {
  title: "B2B late invoice payments and working-capital disruption",
  description: "US B2B suppliers are experiencing late customer payments, unresolved invoice disputes, administrative approval bottlenecks, and unpredictable cash flow. Develop a factual operating solution that identifies root causes, reduces overdue receivables, improves dispute resolution, and specifies tailored just-in-time software. Do not assume financing, guaranteed savings, or legal conclusions without evidence.",
  category: "b2b-cash-flow",
};

const response = await fetch(new URL("/kinetic/execute", baseUrl), {
  method: "POST",
  headers: {
    "content-type": "application/json",
    authorization: `Bearer ${token}`,
  },
  body: JSON.stringify(problem),
  signal: AbortSignal.timeout(120_000),
});
const raw = await response.text();
let result: unknown;
try { result = JSON.parse(raw); } catch { result = { raw }; }
console.log(JSON.stringify({
  submittedAt: new Date().toISOString(),
  endpoint: new URL("/kinetic/execute", baseUrl).toString(),
  httpStatus: response.status,
  ok: response.ok,
  problem,
  response: result,
}, null, 2));
if (!response.ok) process.exit(1);
