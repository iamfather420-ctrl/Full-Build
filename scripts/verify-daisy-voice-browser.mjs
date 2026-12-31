import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const kinetic = (process.env.KINETIC_URL || 'https://solvex-kinetic-120-clone.onrender.com').replace(/\/$/, '');
const onPush = process.env.GITHUB_EVENT_NAME === 'push';
const cases = [
  { name: 'terminal', url: 'https://uarefake.space', apiBase: kinetic },
  ...(onPush ? [{ name: 'public-site', url: 'https://uarefake.com', apiBase: kinetic }] : []),
];

const browser = await chromium.launch({ headless: true });
const failures = [];
try {
  for (const item of cases) {
    const page = await browser.newPage();
    page.setDefaultTimeout(180000);
    try {
      let response;
      let policies = [];
      const attempts = item.name === 'public-site' ? 40 : 1;
      for (let attempt = 1; attempt <= attempts; attempt += 1) {
        response = await page.goto(item.url, { waitUntil: 'domcontentloaded', timeout: 90000 });
        assert.ok(response && response.status() < 400, `${item.name}: page did not load`);
        const headers = response.headers();
        const cspHeader = headers['content-security-policy'] || '';
        const cspMetaLocator = page.locator('meta[http-equiv="Content-Security-Policy" i]');
        const cspMeta = (await cspMetaLocator.count()) ? (await cspMetaLocator.first().getAttribute('content')) || '' : '';
        policies = [cspHeader, cspMeta].filter(Boolean);
        const valid = policies.length > 0 && policies.every((csp) => {
          const scriptSrc = csp.split(';').find((part) => part.trim().startsWith('script-src')) || '';
          const connectSrc = csp.split(';').find((part) => part.trim().startsWith('connect-src')) || '';
          return csp.includes('wasm-unsafe-eval') && scriptSrc.includes('https://solvex-kinetic-120-clone.onrender.com') && connectSrc.includes('https://solvex-kinetic-120-clone.onrender.com') && !scriptSrc.split(/\s+/).includes("'unsafe-eval'");
        });
        if (valid) break;
        if (attempt === attempts) assert.fail(`${item.name}: live deployment has no effective compatible CSP after ${attempts} checks`);
        console.log(`WAIT ${item.name}: waiting for Render to deploy compatible CSP (${attempt}/${attempts})`);
        await new Promise((resolve) => setTimeout(resolve, 15000));
      }
      assert.ok(policies.length > 0, `${item.name}: no effective CSP was found`);
      const result = await page.evaluate(async ({ apiBase, itemName }) => {
        const moduleUrl = `${apiBase}/api/daisy/voice/client.mjs`;
        const clientModule = await import(moduleUrl);
        const client = await clientModule.loadDaisyCanonicalVoiceClient({ apiBase });
        const spoken = await client.speak('SOLVEX Daisy F4 production browser acceptance.');
        const session = await new Promise((resolve, reject) => {
          const sessionBase = itemName === 'terminal' ? window.location.origin : apiBase;
          const wsUrl = sessionBase.replace(/^https:/, 'wss:').replace(/^http:/, 'ws:') + '/api/daisy/session';
          const socket = new WebSocket(wsUrl);
          const timer = setTimeout(() => {
            socket.close();
            reject(new Error('DAISY_SESSION_HANDSHAKE_TIMEOUT'));
          }, 45000);
          let sessionFrame;
          let diagnosticsFrame;
          let presenceFrame;
          socket.onmessage = (event) => {
            let frame;
            try { frame = JSON.parse(event.data); } catch { return; }
            if (frame.type === 'session') {
              sessionFrame = frame;
              socket.send(JSON.stringify({ protocol: 'daisy-session/v1', type: 'diagnostics' }));
            } else if (frame.type === 'diagnostics') {
              diagnosticsFrame = frame;
              socket.send(JSON.stringify({ protocol: 'daisy-session/v1', type: 'presence', present: true, trackCount: 1, confidence: 0.9 }));
            } else if (frame.type === 'presence_ack') {
              presenceFrame = frame;
              socket.send(JSON.stringify({ protocol: 'daisy-session/v1', type: 'action', action: 'marketplace_lookup' }));
            } else if (frame.type === 'error' && frame.code === 'AUTHENTICATED_TENANT_REQUIRED') {
              clearTimeout(timer);
              socket.close();
              resolve({ sessionFrame, diagnosticsFrame, presenceFrame, blockedAction: frame });
            } else if (frame.type === 'error') {
              clearTimeout(timer);
              socket.close();
              reject(new Error('DAISY_SESSION_ERROR_' + frame.code));
            }
          };
          socket.onerror = () => {
            clearTimeout(timer);
            reject(new Error('DAISY_SESSION_WEBSOCKET_ERROR'));
          };
          socket.onclose = () => {
            if (!sessionFrame || !diagnosticsFrame || !presenceFrame) {
              clearTimeout(timer);
              reject(new Error('DAISY_SESSION_CLOSED_EARLY'));
            }
          };
        });
        if (session.sessionFrame?.protocol !== 'daisy-session/v1' || session.sessionFrame?.scope !== 'PUBLIC_GUIDE' || session.sessionFrame?.presenceAuthorizes !== false) {
          throw new Error('DAISY_SESSION_HELLO_CONTRACT_INVALID');
        }
        if (session.diagnosticsFrame?.scope !== 'PUBLIC_GUIDE' || session.diagnosticsFrame?.presenceAuthorizes !== false) {
          throw new Error('DAISY_SESSION_DIAGNOSTICS_AUTHORITY_INVALID');
        }
        if (session.presenceFrame?.authorizationChanged !== false || session.blockedAction?.code !== 'AUTHENTICATED_TENANT_REQUIRED') {
          throw new Error('DAISY_SESSION_PUBLIC_SCOPE_AUTHORIZATION_BYPASS');
        }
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
      }, { apiBase: item.apiBase, itemName: item.name });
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
      console.log(`PASS ${item.name}: daisy-session/v1 WebSocket, non-authorizing presence, and public-scope action denial`);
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
