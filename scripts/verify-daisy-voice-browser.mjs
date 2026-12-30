import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const kinetic = (process.env.KINETIC_URL || 'https://solvex-kinetic-120-clone.onrender.com').replace(/\/$/, '');
const cases = [
  { name: 'terminal', url: 'https://uarefake.space', apiBase: kinetic },
  { name: 'public-site', url: 'https://uarefake.com', apiBase: kinetic },
];

const browser = await chromium.launch({ headless: true });
const failures = [];
try {
  for (const item of cases) {
    const page = await browser.newPage();
    page.setDefaultTimeout(180000);
    try {
      const response = await page.goto(item.url, { waitUntil: 'domcontentloaded', timeout: 90000 });
      assert.ok(response && response.status() < 400, `${item.name}: page did not load`);
      const headers = response.headers();
      const cspHeader = headers['content-security-policy'] || '';
      const cspMetaLocator = page.locator('meta[http-equiv="Content-Security-Policy" i]');
      const cspMeta = (await cspMetaLocator.count()) ? (await cspMetaLocator.first().getAttribute('content')) || '' : '';
      const policies = [cspHeader, cspMeta].filter(Boolean);
      assert.ok(policies.length > 0, `${item.name}: no effective CSP was found`);
      for (const [index, csp] of policies.entries()) {
        assert.ok(csp.includes('wasm-unsafe-eval'), `${item.name}: CSP policy ${index + 1} does not allow WebAssembly compilation`);
        assert.ok(csp.includes('https://solvex-kinetic-120-clone.onrender.com'), `${item.name}: CSP policy ${index + 1} does not allow first-party Kinetic module`);
        const scriptSrc = csp.split(';').find((part) => part.trim().startsWith('script-src')) || '';
        assert.ok(!scriptSrc.split(/\s+/).includes("'unsafe-eval'"), `${item.name}: broad unsafe-eval must remain disabled`);
      }
      assert.ok(csp.includes('wasm-unsafe-eval'), `${item.name}: CSP does not allow WebAssembly compilation`);
      assert.ok(csp.includes('https://solvex-kinetic-120-clone.onrender.com'), `${item.name}: CSP does not allow first-party Kinetic module`);
      const scriptSrc = csp.split(';').find((part) => part.trim().startsWith('script-src')) || '';
      assert.ok(!scriptSrc.split(/\s+/).includes("'unsafe-eval'"), `${item.name}: broad unsafe-eval must remain disabled`);
      const result = await page.evaluate(async ({ apiBase }) => {
        const moduleUrl = `${apiBase}/api/daisy/voice/client.mjs`;
        const clientModule = await import(moduleUrl);
        const client = await clientModule.loadDaisyCanonicalVoiceClient({ apiBase });
        const spoken = await client.speak('SOLVEX Daisy F4 production browser acceptance.');
        const bytes = spoken.wavBytes instanceof ArrayBuffer ? new Uint8Array(spoken.wavBytes) : new Uint8Array();
        return {
          ok: spoken.ok,
          profileId: spoken.profileId,
          provider: spoken.provider,
          voiceId: spoken.voiceId,
          fallbackVoice: spoken.fallbackVoice,
          sampleRateHz: spoken.sampleRateHz,
          byteLength: bytes.byteLength,
          riff: String.fromCharCode(...bytes.subarray(0, 4)),
          wave: String.fromCharCode(...bytes.subarray(8, 12)),
        };
      }, { apiBase: item.apiBase });
      assert.equal(result.ok, true, `${item.name}: synthesis did not succeed`);
      assert.equal(result.profileId, 'daisy-haminja-canonical-v1');
      assert.equal(result.provider, 'supertonic-3');
      assert.equal(result.voiceId, 'F4');
      assert.equal(result.fallbackVoice, null);
      assert.ok(result.sampleRateHz > 0);
      assert.ok(result.byteLength > 44);
      assert.equal(result.riff, 'RIFF');
      assert.equal(result.wave, 'WAVE');
      console.log(`PASS ${item.name}: actual browser ONNX synthesis produced ${result.byteLength} bytes of canonical F4 WAV audio`);
    } catch (error) {
      failures.push(`${item.name}: ${error instanceof Error ? error.message : String(error)}`);
      console.error(`FAIL ${item.name}:`, error);
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
if (failures.length) throw new Error(failures.join('\n'));
