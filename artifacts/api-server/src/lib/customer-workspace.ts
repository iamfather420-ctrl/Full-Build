export function customerWorkspacePage(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>SOLVEX customer workspace</title>
<style>
  body { margin: 0; background: #07090f; color: #d7deea; font-family: ui-monospace, monospace; }
  main { max-width: 880px; margin: 0 auto; padding: 24px; }
  h1 { font-size: 18px; font-weight: 600; margin: 0 0 8px; }
  p { color: #8b97a8; font-size: 13px; }
  label { display: block; margin: 14px 0 6px; font-size: 12px; color: #9aa6b8; }
  input, textarea { width: 100%; box-sizing: border-box; background: #10151d; color: #eef3f8; border: 1px solid #2a3442; padding: 10px; font: inherit; }
  textarea { min-height: 140px; }
  button { margin-top: 12px; margin-right: 8px; background: #d7deea; color: #10151d; border: 0; padding: 10px 14px; font: inherit; cursor: pointer; }
  button:disabled { opacity: 0.45; cursor: default; }
  #screen { margin-top: 18px; min-height: 220px; background: #05070b; border: 1px solid #243041; padding: 14px; white-space: pre-wrap; }
  .ok { color: #9ddeb5; } .bad { color: #f0a3a3; }
  .boundary { margin-top: 16px; padding: 12px; border: 1px solid #725d36; color: #e7c98b; font-size: 12px; }
</style>
</head>
<body>
<main>
  <h1>Customer workspace</h1>
  <p>Submit a real business problem and inspect the candidate sandbox result. A passing candidate check is not independent factual verification or delivery approval.</p>
  <p><a href="/api/login?returnTo=/customer">Sign in to your SOLVEX tenant</a></p>
  <label for="title">Problem title</label>
  <input id="title" maxlength="300">
  <label for="description">Problem</label>
  <textarea id="description" maxlength="12000"></textarea>
  <button id="run" type="button">Run candidate sandbox checks</button>
  <div class="boundary">PROOF BEFORE PURCHASE: JIT delivery, purchase eligibility, publication, and production release remain blocked until a tenant-bound evidence package has been independently assessed and approved by an authorized human.</div>
  <div id="screen">Waiting for a problem.</div>
</main>
<script>
const title = document.querySelector("#title");
const description = document.querySelector("#description");
const run = document.querySelector("#run");
const screen = document.querySelector("#screen");
function visible(line) {
  const text = line.toLowerCase();
  return !["paradox", "tether", "brain", "daisy", "catalog", "heuristic", "kernel", "dn-"].some((word) => text.includes(word));
}
async function typeLines(lines) {
  screen.textContent = "";
  for (const line of lines.filter(visible)) {
    screen.textContent += line + "\\n";
    await new Promise((resolve) => setTimeout(resolve, 90));
  }
}
run.addEventListener("click", async () => {
  run.disabled = true;
  screen.textContent = "Running bounded candidate sandbox checks...";
  try {
    const response = await fetch("/kinetic/proof-terminal", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: title.value, description: description.value, category: "customer" })
    });
    const body = await response.json();
    if (!response.ok) {
      screen.textContent = response.status === 401
        ? "Sign in to your SOLVEX tenant before submitting a problem."
        : body.error || body.state || "The proof terminal rejected the problem.";
      return;
    }
    await typeLines(body.transcript || []);
    screen.textContent += body.terminalStatus === "PROOF_PASSED"
      ? "\\nCandidate sandbox checks passed. This is not independent factual verification.\\nJIT delivery remains BLOCKED.\\n"
      : "\\nCandidate sandbox checks did not pass. JIT delivery remains BLOCKED.\\n";
  } catch (error) {
    screen.textContent = "The proof terminal could not be reached.";
  } finally {
    run.disabled = false;
  }
});
</script>
</body>
</html>`;
}

/** Legacy delivery endpoint is intentionally fail-closed until proof-domain approval exists. */
export async function deliverProvedJit(_input: {
  email: string;
  proofPassed: boolean;
  jit: { sha256: string; source: string } | null;
}): Promise<{
  purchase: "NOT_A_PAID_SALE";
  paymentsEnabled: false;
  productionAuthorized: false;
  delivery: "PROOF_REQUIRED";
  jitSha256: null;
}> {
  return {
    purchase: "NOT_A_PAID_SALE",
    paymentsEnabled: false,
    productionAuthorized: false,
    delivery: "PROOF_REQUIRED",
    jitSha256: null,
  };
}
