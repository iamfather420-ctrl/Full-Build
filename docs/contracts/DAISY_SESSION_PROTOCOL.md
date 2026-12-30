# Daisy session protocol

Authoritative backend: Full-Build Kinetic on Render (`/api/daisy/session`).
Clients: `uarefake.com`, `uarefake.space`, and the Android app.

Speech recognition stays on the client (browser Web Speech API or Android `SpeechRecognizer`). This server does not accept audio for ASR.

The `ws` package is not a repository dependency. The session endpoint uses a first-party RFC 6455 server on the existing Kinetic HTTP process.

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

Resume succeeds only when the reconnecting principal matches the original tenant (or both are public). Cross-tenant resume is rejected.

Unauthenticated allowlisted origins receive `PUBLIC_GUIDE` scope. Tenant cookies receive `TENANT` scope.

## Server hello

```json
{
  "type": "session",
  "sessionId": "<uuid>",
  "state": "idle",
  "scope": "PUBLIC_GUIDE" | "TENANT",
  "speechRecognition": "CLIENT_SIDE_ONLY",
  "asr": "NONE"
}
```

## Turn states

`idle | listening | thinking | speaking | working`

Every state change is sent as:

```json
{ "type": "state", "sessionId": "<uuid>", "turnId": "<uuid>|null", "state": "thinking" }
```

## Client frames

| type | purpose |
|---|---|
| `listen` | Client started capture. Server moves to `listening`. |
| `prompt` | `{ "type":"prompt", "text":"..." }` after client-side ASR or typed input. |
| `interrupt` | Abort in-flight inference and remaining TTS chunks. |
| `action` | Typed SOLVEX intent. Tenant scope only. |

Public guide sessions may `listen`, `prompt`, and `interrupt`. They cannot submit problems or read tenant jobs, receipts, or artifacts.

## Typed actions

The local 135M model is not used for multi-step tool planning. Clients trigger actions explicitly.

### `submit_problem`

```json
{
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
{ "type": "action", "action": "check_job", "jobId": "<uuid>" }
```

Reads tenant-scoped enterprise job state only. If persistence is unavailable the result is `PERSISTENCE_BLOCKED`. Progress is never invented.

### `get_receipt`

Returns the last confirmed Kinetic receipt from this session, or tenant-scoped job stage evidence for `jobId`.

### `get_artifact`

Returns artifact id/digest metadata when a real job record has them. Artifact bytes are not fabricated. `releaseAuthorized` remains false.

### `marketplace_lookup`

Reads the published marketplace catalog. If the catalog store is unavailable, returns an empty list and `AUTHORITATIVE_CATALOG_UNAVAILABLE`.

## Server content frames

- `{ "type":"text", "turnId", "text", "scope", "toolExecution":"NOT_PERFORMED" }`
- `{ "type":"audio_chunk", "turnId", "sequence", "audioBase64", "contentType":"audio/wav", "voiceId":"F4", "fallbackVoice": null }`
- `{ "type":"audio_end", "turnId", "fallbackVoice": null }`
- `{ "type":"voice_unavailable", "code":"DAISY_CANONICAL_VOICE_UNAVAILABLE", "fallbackVoice": null }`
- `{ "type":"job_progress", "source", "invented": false, ...real fields only }`
- `{ "type":"action_result", "result": { ... } }`
- `{ "type":"interrupted", "turnId" }`
- `{ "type":"error", "code", "message" }`

Audio chunks are sequenced from 1. Clients must play them in order and must not substitute another voice if `voice_unavailable` arrives.

If the local model cannot load within the process memory limit, the server returns `DAISY_LOCAL_MODEL_MEMORY_INSUFFICIENT` and generates no reply.
