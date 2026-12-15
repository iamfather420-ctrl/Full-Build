# Training trust-root provisioning

This file documents the human ceremony. It does not provision a key.
The directory must contain no private key and no placeholder public key.
Until a human installs a real public key, optimizer authorization fails closed.

## What may be installed

Only an Ed25519 public key, SPKI PEM, named `<key-id>.spki.pem`.
The key id is that filename without `.spki.pem`.
The verifier ignores every other file. A private key in this directory is a defect, not a credential.

## Generate the key offline

Run this on a machine that is not this repository and not CI. Do not commit the private key.

```
openssl genpkey -algorithm ED25519 -out daisy-training-root.pkcs8.pem
openssl pkey -in daisy-training-root.pkcs8.pem -pubout -out <key-id>.spki.pem
```

Keep `daisy-training-root.pkcs8.pem` outside the repository.
Copy only `<key-id>.spki.pem` into `training/daisy-smollm2/trust-root/`.

## What a signature must bind

The signed record uses schema `daisy-training-authorization/v1`.
The signature covers the canonical JSON of every field except `signature`: object keys sorted, no extra whitespace.
The signature is Ed25519, base64.

Required fields:

- `keyId`: the installed public-key filename stem.
- `scope`: exactly `optimizer-update`. No other scope permits a weight update.
- `approver`: the human who controls the private key. An agent, a workflow, or a manifest flag is not an approver.
- `tenant`: `iamfather420-ctrl/Full-Build`.
- `documentId`: the corpus being trained, not a shared project name.
  The Library of Congress corpus uses `loc-english-language-model-corpus`.
  The open-language corpus uses `daisy-open-language-corpus`.
  A signature for one document id does not authorize the other.
  The Library of Congress gate is not a Daisy-corpus signing authority.
- `sourceSha256`: the SHA-256 of the training file, recomputed at the optimizer step and matched to the dataset manifest and the source-text hashes. The value inside the authorization record is not the source of truth.
- `issuedAt` and `expiresAt`: ISO-8601 timestamps. `expiresAt` must be in the future at the moment of that step.

`train.py` and `train_text.py` call this check inside `optimizer.step`, not only before `trainer.train()`.
An authorization that expires or is revoked between steps must stop the next update.

## Revocation

A revocation uses schema `daisy-training-revocation/v1`, signed by a currently trusted key, and is placed in the gate file's `revocations` array.
It names the same `documentId`, `sourceSha256`, and `tenant`, and carries `revokedAt`.
The next optimizer step must fail closed.

## Rotation

1. Generate a new key id offline.
2. Install the new public key.
3. Sign replacement authorizations with the new key.
4. Publish revocations for the old authorizations.
5. Remove the old public key.

Do not leave an old public key installed after it is no longer trusted.

## Open-language corpus

No key in this directory authorizes `daisy-open-language-corpus`.
The unsigned request is `daisy-open-language-corpus-request.json` in this directory.
It is not a signature, not a trust anchor, and not a gate the trainer can accept.

The human who will own the private key must, on a machine that is not this repository and not CI:

1. Run the offline `openssl genpkey` commands above. Do not send the private key to an agent or commit it.
2. Choose a key id and copy only `<key-id>.spki.pem` into this directory. That commit is the trust-establishment step. Until that file is reviewed and committed, the key is not trusted.
3. Sign a `daisy-training-authorization/v1` record whose canonical bytes include every field except `signature`. Required binding:
   - `documentId`: `daisy-open-language-corpus`
   - `sourceSha256`: `6234b8bed7fa032b95dc7abe3bd2e24a6aed02bf201a67a3a022189f049acec3`
   - `tenant`: `iamfather420-ctrl/Full-Build`
   - `scope`: `optimizer-update`
   - `approver`: the human who holds the private key
   - `keyId`: the installed public-key filename stem
   - `algorithm`: `Ed25519`
   - `operation`: `daisy-model-training`
   - `authorizationId`: a new id chosen by that human for this grant
   - `issuedAt` and `expiresAt`: a finite window. The verifier rejects an expiry at every optimizer step and rejects an `issuedAt` more than five minutes in the future.
4. Put the signed record on the gate file's `authorization` field. Point `DAISY_LEARNING_GATE` at that file. Do not reuse the Library of Congress gate.

An agent must not generate this key, install a public key, or fill `signature`.

## Recovery

If the private key is lost or exposed, delete its public key from this directory.
That returns the root to fail-closed. There is no break-glass key and no way for this repository to reissue signatures.
A new human ceremony is required. Source approval is a separate decision and is not restored by a new key.

## Verification

This procedure was read and not executed by an agent. No private key was generated or installed.
The owner later committed `daisy-training-root.spki.pem`. That public key is the trust root. It is not a signature, and it does not authorize training.
The private key stays with the human approver and never enters this repository.

