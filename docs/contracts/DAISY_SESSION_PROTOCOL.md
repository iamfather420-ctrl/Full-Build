# Daisy session protocol v1

Protocol id: `daisy-session/v1`

Authoritative backend: Full-Build Kinetic on Render (`WSS /api/daisy/session`).
Clients: `uarefake.com`, `uarefake.space`, and the Android app.

This document is the contract those three clients implement. Camera, gaze, mouth, and speech recognition stay on the client. The server never receives images, landmarks, raw audio, or biometric templates.

The `ws` package is not a repository dependency. The session endpoint uses a first-party RFC 6455 server on the existing Kinetic HTTP process.

Every JSON frame SHOULD include `"protocol": "daisy-session/v1"`. Frames that omit it are accepted as v1. Any other protocol value is rejected with `UNSUPPORTED_PROTOCOL`.

## Connect

```
GET /api/daisy/session
Upgrade: websocket
Origin: one of the Daisy allowlisted origins
Cookie: sid=<tenant session>   # required for tenant scope
```

Optional resume:

```
GET /api/daisy/session?sessionId=<id>
```

Resume succeeds only when the reconnecting principal matches the original tenant, or both sides are public. Cross-tenant resume is rejected with `SESSION_RESUME_REJECTED`.

Unauthenticated allowlisted origins receive `PUBLIC_GUIDE` scope. Tenant cookies receive `TENANT` scope.

Presence, attention, and client conversation state never grant authorization, tenant scope, or execution authority.

## Server hello

```json
{
  "protocol": "daisy-session/v1",
  "type": "session",
  "sessionId": "<uuid>",
  "state": "IDLE",
  "scope": "PUBLIC_GUIDE",
  "speechRecognition": "CLIENT_SIDE_ONLY",
  "asr": "NONE",
  "presenceAuthorizes": false
}
```

## Client conversation states

Clients own the presence-awareness state machine and report it with `client_state` frames. The server stores the last reported state for diagnostics and resume. It does not infer presence from the camera.

Allowed `state` values:

| State | Meaning |
|---|---|
| `DISABLED` | Presence conversation is off. Manual text remains available. |
| `PERMISSION_REQUIRED` | Camera and/or microphone permission is missing. |
| `IDLE` | No person engaged. |
| `PRESENCE_DETECTED` | At least one person is in view. |
| `ATTENTION_DETECTED` | A person appears to be looking toward Daisy. |
| `SPEECH_INTENT_DETECTED` | Visual/audio evidence suggests the person is addressing Daisy. |
| `LISTENING` | Client is capturing the current utterance. |
| `PROCESSING` | Client submitted a turn; server is working. |
| `RESPONDING` | Daisy is delivering text and canonical audio. |
| `TURN_HANDOFF` | Daisy finished; the turn returns to the user. |
| `WAITING_FOR_USER` | Daisy is attentive for the next turn. |
| `TEMPORARILY_UNAVAILABLE` | A recoverable sensor, network, or voice failure. |
| `ERROR` | The client conversation machine is in an error state. |

Primary flow:

`IDLE → PRESENCE_DETECTED → ATTENTION_DETECTED → SPEECH_INTENT_DETECTED → LISTENING → PROCESSING → RESPONDING → TURN_HANDOFF → WAITING_FOR_USER → LISTENING`

Looking at Daisy alone must not start a conversation. Brief look-away or pause must not terminate the session.

### Client `client_state` frame

```json
{
  "protocol": "daisy-session/v1",
  "type": "client_state",
  "state": "ATTENTION_DETECTED"
}
```

Server ack:

```json
{
  "protocol": "daisy-session/v1",
  "type": "client_state_ack",
  "sessionId": "<uuid>",
  "state": "ATTENTION_DETECTED",
  "authorizationChanged": false
}
```

Unknown states are rejected with `INVALID_CLIENT_STATE`.

## Presence frames

Presence is a coarse, non-biometric signal computed on the client.

```json
{
  "protocol": "daisy-session/v1",
  "type": "presence",
  "present": true,
  "trackCount": 1,
  "confidence": 0.84
}
```

Rules:

- `present` is boolean.
- `trackCount` is an anonymous integer count of temporary visual tracks, `0..16`.
- `confidence` is a number from `0` to `1`.
- Forbidden fields include `image`, `frame`, `jpeg`, `png`, `landmarks`, `face`, `embedding`, `biometric`, `identity`, `name`, and any pixel payload.
- A forbidden field is rejected with `PRESENCE_BIOMETRIC_REJECTED`.
- Presence never changes `scope`, never authenticates a tenant, and never authorizes `action` frames.

Server ack:

```json
{
  "protocol": "daisy-session/v1",
  "type": "presence_ack",
  "sessionId": "<uuid>",
  "present": true,
  "trackCount": 1,
  "confidence": 0.84,
  "authorizationChanged": false
}
```

## Text turn submission

Speech recognition runs on the client (browser Web Speech API or Android `SpeechRecognizer`). The client submits the resulting text.

```json
{
  "protocol": "daisy-session/v1",
  "type": "prompt",
  "text": "What is SOLVEX?"
}
```

`type: "turn"` is accepted as an alias of `prompt`. Empty text is rejected with `TEXT_REQUIRED`. The server does not accept audio for ASR.

## Interrupt / barge-in

```json
{
  "protocol": "daisy-session/v1",
  "type": "interrupt"
}
```

The server aborts in-flight inference and remaining TTS chunks through `AbortController`, then sends:

```json
{ "protocol": "daisy-session/v1", "type": "interrupted", "sessionId": "<uuid>", "turnId": "<uuid>|null" }
```

The client must stop playback immediately. After interrupt, the server reports `LISTENING` so the client can capture the new utterance.

## Response text, canonical audio, and turn handoff

Server processing states:

1. `PROCESSING` while first-party inference runs
2. `text` frame with the attested reply
3. `RESPONDING` while canonical audio chunks are sent
4. `audio_chunk` frames sequenced from 1
5. `audio_end`
6. `TURN_HANDOFF`
7. `WAITING_FOR_USER`

```json
{ "protocol": "daisy-session/v1", "type": "text", "turnId": "<uuid>", "text": "...", "scope": "PUBLIC_GUIDE", "toolExecution": "NOT_PERFORMED" }
{ "protocol": "daisy-session/v1", "type": "audio_chunk", "turnId": "<uuid>", "sequence": 1, "contentType": "audio/wav", "voiceId": "F4", "provider": "supertonic-3", "audioBase64": "<wav>", "fallbackVoice": null }
{ "protocol": "daisy-session/v1", "type": "audio_end", "turnId": "<uuid>", "fallbackVoice": null }
{ "protocol": "daisy-session/v1", "type": "turn_handoff", "sessionId": "<uuid>", "turnId": "<uuid>" }
{ "protocol": "daisy-session/v1", "type": "state", "sessionId": "<uuid>", "turnId": "<uuid>", "state": "WAITING_FOR_USER" }
```

Clients must play chunks in sequence order. If voice fails:

```json
{ "protocol": "daisy-session/v1", "type": "voice_unavailable", "code": "DAISY_CANONICAL_VOICE_UNAVAILABLE", "fallbackVoice": null }
```

Clients must show the text and must not substitute another voice.

If the local model cannot load within the process memory limit, the server returns `DAISY_LOCAL_MODEL_MEMORY_INSUFFICIENT` and generates no reply.

## Diagnostics

Client request:

```json
{ "protocol": "daisy-session/v1", "type": "diagnostics" }
```

Server response:

```json
{
  "protocol": "daisy-session/v1",
  "type": "diagnostics",
  "sessionId": "<uuid>",
  "scope": "PUBLIC_GUIDE",
  "serverState": "WAITING_FOR_USER",
  "clientState": "WAITING_FOR_USER",
  "presence": { "present": true, "trackCount": 1, "confidence": 0.84 },
  "speechRecognition": "CLIENT_SIDE_ONLY",
  "asr": "NONE",
  "presenceAuthorizes": false,
  "resumed": false
}
```

Diagnostics never include images, landmarks, raw audio, tenant secrets, or another tenant's data.

## Session resume

Reconnect with `?sessionId=<id>`. The hello frame includes `"resumed": true` when the prior session was restored. History, last confirmed Kinetic receipt, last client state, and last coarse presence snapshot are retained for that session id. Resume does not restore camera frames or biometric data, because those are never stored.

## Other client frames

| type | purpose |
|---|---|
| `listen` | Compatibility alias. Server records `LISTENING`. Prefer `client_state`. |
| `action` | Typed SOLVEX intent. Tenant scope only. |

Public guide sessions may report presence and client state, submit text turns, interrupt, request diagnostics, and resume. They cannot submit problems or read tenant jobs, receipts, or artifacts.

## Typed actions

The local 135M model is not used for multi-step tool planning. Clients trigger actions explicitly.

### `submit_problem`

```json
{
  "protocol": "daisy-session/v1",
  "type": "action",
  "action": "submit_problem",
  "title": "...",
  "description": "...",
  "customerConfirmed": true
}
```

Requires tenant session and `customerConfirmed: true`. Runs `runCanonicalKineticProblem`. Release stays unauthorized.

### `check_job`

```json
{ "protocol": "daisy-session/v1", "type": "action", "action": "check_job", "jobId": "<uuid>" }
```

Reads tenant-scoped enterprise job state only. If persistence is unavailable the result is `PERSISTENCE_BLOCKED`. Progress is never invented.

### `get_receipt`

Returns the last confirmed Kinetic receipt from this session, or tenant-scoped job stage evidence for `jobId`.

### `get_artifact`

Returns artifact id/digest metadata when a real job record has them. Artifact bytes are not fabricated. `releaseAuthorized` remains false.

### `marketplace_lookup`

Reads the published marketplace catalog. If the catalog store is unavailable, returns an empty list and `AUTHORITATIVE_CATALOG_UNAVAILABLE`.

## Other server frames

- `{ "type":"job_progress", "source", "invented": false, ...real fields only }`
- `{ "type":"action_result", "result": { ... } }`
- `{ "type":"error", "code", "message" }`

## Privacy and security

- No raw camera frames on this socket.
- No facial landmarks or biometric templates.
- Presence is not identity and is not authorization.
- Expired or invalid tenant sessions fail closed.
- Cross-tenant resume is rejected.
- Capability ≠ Authority ≠ Authorization ≠ Execution.
