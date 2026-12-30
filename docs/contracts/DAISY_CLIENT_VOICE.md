# Daisy client canonical voice

SOLVEX is the Infinite Space Solution Engine. Daisy Haminja is a separate guide. This contract is only for Daisy speech on `.com`, `.space`, and the Android WebView.

The free-plan Kinetic server cannot hold the Supertonic 3 worker. `POST /api/daisy/voice/speak` stays fail-closed with `503 DAISY_CANONICAL_VOICE_UNAVAILABLE` when memory is insufficient. Canonical speech on those clients runs the **same** Supertonic 3 F4 model in the client with ONNX Runtime Web / WASM. This is not `speechSynthesis` and not Android TTS.

## Measured feasibility

Local Chrome headless, WASM, one thread, phrase `Hello.`, F4, speed 0.9, 8 steps:

| Measurement | Value |
|---|---|
| Weight download | 380.4 MB ONNX + JSON, plus 12 MB WASM runtime |
| Model load | 2.4 s |
| Synthesis | 3.0 s |
| Output | 44.1 kHz mono, 61,440 samples, 1.347 s — same sample count as the Python worker |
| Chrome RSS after load | about 1.6 GB |
| JS heap | about 102 MB |

Desktop browsers can run this. Low-memory Android WebViews may fail to load the 245 MB vector estimator. If a client cannot load the model, show text and keep `fallbackVoice: null`.

If the owner later wants server-side synthesis, the minimum Render RAM is 2 GB. 1 GB is not enough for Kinetic Node (~312 MB) plus the Supertonic worker (~477–600 MB).

## Endpoints

Base: `https://solvex-kinetic-120-clone.onrender.com`

Allowed origins: `https://uarefake.com`, `https://www.uarefake.com`, `https://uarefake.space`, `https://www.uarefake.space`, `https://localhost`, `capacitor://localhost`, `ionic://localhost`.

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/daisy/voice/profile` | Canonical F4 profile |
| `GET` | `/api/daisy/voice/client` | Client contract, weight URLs, SHA-256 pins |
| `GET` | `/api/daisy/voice/client.mjs` | First-party client module |
| `GET` | `/api/daisy/voice/weights/onnx/duration_predictor.onnx` | Pinned weight |
| `GET` | `/api/daisy/voice/weights/onnx/text_encoder.onnx` | Pinned weight |
| `GET` | `/api/daisy/voice/weights/onnx/vector_estimator.onnx` | Pinned weight |
| `GET` | `/api/daisy/voice/weights/onnx/vocoder.onnx` | Pinned weight |
| `GET` | `/api/daisy/voice/weights/onnx/tts.json` | Model config |
| `GET` | `/api/daisy/voice/weights/onnx/unicode_indexer.json` | Unicode indexer |
| `GET` | `/api/daisy/voice/weights/voice_styles/F4.json` | F4 style |
| `GET` | `/api/daisy/voice/runtime/ort.wasm.min.mjs` | Vendored ONNX Runtime Web |
| `GET` | `/api/daisy/voice/runtime/ort-wasm-simd-threaded.mjs` | WASM glue |
| `GET` | `/api/daisy/voice/runtime/ort-wasm-simd-threaded.wasm` | WASM binary |

Weight responses include `X-Checksum-SHA256`. The server refuses to serve a file whose digest does not match `config/model-weight-manifest.json`. Clients must hash the downloaded bytes and refuse a mismatch. Do not load weights or WASM from a third-party CDN.

## Client adoption

```js
import { loadDaisyCanonicalVoiceClient } from "https://solvex-kinetic-120-clone.onrender.com/api/daisy/voice/client.mjs";

const voice = await loadDaisyCanonicalVoiceClient({
  apiBase: "https://solvex-kinetic-120-clone.onrender.com",
});
const spoken = await voice.speak("Come and explore SOLVEX.");
const audio = new Audio(URL.createObjectURL(new Blob([spoken.wavBytes], { type: "audio/wav" })));
await audio.play();
```

`speak()` returns `{ wav, wavBytes, sampleRateHz, durationSec, voiceId: "F4", fallbackVoice: null }`. Drive lip sync from `wav` / the playing audio element. Do not substitute another voice if load or synthesis fails.

The shared module lives at `src/daisy-voice/daisyCanonicalVoiceClient.mjs`. Vendored runtime files live at `public/daisy-voice/ort/`.
