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

The Kinetic image must be able to run `python3` and import `supertonic`. Optional env:

- `DAISY_VOICE_PYTHON` (default `python3`)
- `DAISY_VOICE_SYNTH_SCRIPT` (default `scripts/daisy_canonical_voice_synthesize.py`)
- `DAISY_VOICE_SYNTH_TIMEOUT_MS` (default `60000`)

The first synthesis may download the official Supertonic 3 weights from Hugging Face.

## Non-canonical paths to remove later

- `artifacts/api-server/src/routes/openai.ts` `POST /openai/conversations/:id/tts` (`nova`)
- `app/src/main/java/com/example/engine/VoiceCoPilot.kt` Android default TTS
- `.com` `speechSynthesis` dynamic replies
