import { DaisyAuthEmailDelivery } from "../../../../src/auth/DaisyAuthEmailDelivery";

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
</style>
</head>
<body>
<main>
  <h1>Customer workspace</h1>
  <p>You stay on this screen. Enter the problem, watch the proof terminal, then purchase to have the JIT software emailed. Payments are not connected, so purchase does not charge a card. The screen does not show how the engine is built.</p>
  <label for="email">Your email</label>
  <input id="email" type="email" autocomplete="email" placeholder="you@company.com">
  <label for="title">Problem title</label>
  <input id="title" maxlength="300">
  <label for="description">Problem</label>
  <textarea id="description" maxlength="12000"></textarea>
  <button id="run" type="button">Run the proof terminal</button>
  <button id="buy" type="button" disabled>Purchase — email me the JIT software</button>
  <div id="screen">Waiting for a problem.</div>
</main>
<script>
const email = document.querySelector("#email");
const title = document.querySelector("#title");
const description = document.querySelector("#description");
const run = document.querySelector("#run");
const buy = document.querySelector("#buy");
const screen = document.querySelector("#screen");
const saved = localStorage.getItem("solvex-customer-email");
if (saved) email.value = saved;
email.addEventListener("change", () => localStorage.setItem("solvex-customer-email", email.value.trim()));
let proved = false;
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
  proved = false;
  buy.disabled = true;
  run.disabled = true;
  screen.textContent = "Running the proof terminal...";
  try {
    const response = await fetch("/kinetic/proof-terminal", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: title.value, description: description.value, category: "customer" })
    });
    const body = await response.json();
    if (!response.ok) {
      screen.textContent = body.error || "The proof terminal rejected the problem.";
      return;
    }
    await typeLines(body.transcript || []);
    proved = body.terminalStatus === "PROOF_PASSED";
    buy.disabled = !proved;
    screen.textContent += proved
      ? "\\nProof passed. The JIT software stays here until you purchase it.\\n"
      : "\\nProof did not pass. Nothing will be emailed.\\n";
  } catch (error) {
    screen.textContent = "The proof terminal could not be reached.";
  } finally {
    run.disabled = false;
  }
});
buy.addEventListener("click", async () => {
  buy.disabled = true;
  screen.textContent += "\\nSending the JIT software to " + email.value.trim() + "...\\n";
  try {
    const response = await fetch("/kinetic/jit-email", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: email.value, title: title.value, description: description.value, category: "customer" })
    });
    const body = await response.json();
    screen.textContent += (body.delivery || body.error || "Delivery did not complete.") + "\\n";
    if (body.jitSha256) screen.textContent += "sha256 " + body.jitSha256 + "\\n";
    screen.textContent += "payments=off  production-release=blocked\\n";
  } catch (error) {
    screen.textContent += "Email delivery could not be reached.\\n";
  } finally {
    buy.disabled = !proved;
  }
});
</script>
</body>
</html>`;
}

export async function deliverProvedJit(input: {
  email: string;
  proofPassed: boolean;
  jit: { sha256: string; source: string } | null;
}): Promise<{
  purchase: "NOT_A_PAID_SALE";
  paymentsEnabled: false;
  productionAuthorized: false;
  delivery: "SENT" | "EMAIL_NOT_CONFIGURED" | "PROOF_REQUIRED" | "EMAIL_REJECTED";
  jitSha256: string | null;
}> {
  const base = {
    purchase: "NOT_A_PAID_SALE" as const,
    paymentsEnabled: false as const,
    productionAuthorized: false as const,
    jitSha256: input.jit?.sha256 ?? null,
  };
  if (!input.proofPassed || !input.jit) return { ...base, delivery: "PROOF_REQUIRED" };
  try {
    const mail = DaisyAuthEmailDelivery.fromEnvironment();
    await mail.sendJitSoftware(input.email, input.jit.sha256, input.jit.source);
    return { ...base, delivery: "SENT" };
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.startsWith("BLOCKED:")) return { ...base, delivery: "EMAIL_NOT_CONFIGURED" };
    return { ...base, delivery: "EMAIL_REJECTED" };
  }
}
