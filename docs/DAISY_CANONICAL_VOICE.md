# Daisy canonical voice

SOLVEX is the Infinite Space Solution Engine. Daisy Haminja is a separate guide. This document covers only Daisy speech output.

## Canonical reference

The uarefake.com walkthrough plays two files, in this order:

1. `daisy_part1_matched.mp3` (0.00s–122.68s)
2. `for-those-of-you-visiting-to-explore-a-ttsmaker.app_3aacebb3.wav` (starts when part 1 ends)

The owner requires the **second** segment everywhere. That WAV is the canonical reference. SHA-256:

`3aacebb3f0b3576e485478adadd98928fc35642711c01b950db95aa28c9ad7cc`

Full-Build does not currently store those walkthrough audio files. Play order was confirmed from `.com` source and the live uarefake.com bundle.

## Voice profile

Single source of truth: `config/daisy-canonical-voice.json`

- Provider: Supertonic 3 (`Supertone/supertonic-3`), OpenRAIL-M
- Voice id: `F4` (Olivia)
- Speed: `0.9`
- Pitch: `1.0` (provider default; Supertonic has no separate pitch control)
- Style: default
- Output: WAV, 44.1 kHz mono

No paid API key is required. Do not set Azure, OpenAI, or Gemini credentials for this path.

## Endpoint

Mounted on the Kinetic Render service `solvex-kinetic-120-clone`.

- `GET /api/daisy/voice/profile`
- `POST /api/daisy/voice/speak`
- `GET /api/daisy/voice/client` and checksum-pinned `/weights/*` plus `/runtime/*` for client-side Supertonic 3 F4. See `docs/contracts/DAISY_CLIENT_VOICE.md`.

`POST` body:

```json
{ "text": "Come and explore the guest profile." }
```

Success:

```json
{
  "ok": true,
  "cached": false,
  "profileId": "daisy-haminja-canonical-v1",
  "provider": "supertonic-3",
  "voiceId": "F4",
  "contentType": "audio/wav",
  "sampleRateHz": 44100,
  "textSha256": "<hex>",
  "audioBase64": "<wav>",
  "wordTimings": null,
  "visemes": null,
  "timingsAvailable": false,
  "fallbackVoice": null
}
```

Auth:

- Authenticated tenant session, or
- Public request from `https://uarefake.com`, `https://www.uarefake.com`, `https://uarefake.space`, or `https://www.uarefake.space`, rate-limited to 30 requests / 10 minutes / IP

Errors always include `"fallbackVoice": null` and `"audioBase64": null`. If Supertonic is unavailable the status is `503` with `DAISY_CANONICAL_VOICE_UNAVAILABLE`. Clients must show text. They must not switch to OpenAI `nova`, Android TTS, or any other voice.

## Render runtime

The Kinetic image must be able to run `python3` and import `supertonic`. Synthesis uses a persistent warm worker (`scripts/daisy_canonical_voice_worker.py`) that starts lazily, keeps a bounded queue, restarts after a crash, and shuts down when idle so the Render free 512 MB plan can reclaim memory. Optional env:

- `DAISY_VOICE_PYTHON` (default `python3`)
- `DAISY_VOICE_WORKER_SCRIPT` (default `scripts/daisy_canonical_voice_worker.py`)
- `DAISY_VOICE_WORKER_IDLE_MS` (default `45000`, or `15000` when the process memory limit is 512 MB)
- `DAISY_VOICE_SYNTH_TIMEOUT_MS` (default `60000`)

Local measurement on this implementation (Supertonic 3, F4, speed 0.9, phrase `Come and explore SOLVEX.`): cold one-shot spawn ~3.4 s; first warm request ~1.4 s; second warm request ~0.6–0.7 s. Warm worker RSS was ~501–506 MB. That does not leave room for the Kinetic Node process inside a 512 MB Render free instance, so the worker starts lazily and must idle-shutdown. Concurrent warm TTS plus Node on the free plan can exceed the memory ceiling.

The first synthesis may download the official Supertonic 3 weights from Hugging Face.

## Non-canonical paths to remove later

- `artifacts/api-server/src/routes/openai.ts` `POST /openai/conversations/:id/tts` (`nova`)
- `app/src/main/java/com/example/engine/VoiceCoPilot.kt` Android default TTS
- `.com` `speechSynthesis` dynamic replies
