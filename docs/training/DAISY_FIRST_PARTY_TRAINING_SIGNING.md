# Daisy first-party training signing guide

This is the owner ceremony for authorizing Daisy first-party training. It uses the repository's existing Ed25519 mechanism. It does not install a key and it does not sign anything.

The trust root is `training/daisy-smollm2/trust-root/`. That directory is empty on purpose. Until a real public key is installed, vocabulary building and corpus training fail closed.

Never put a private key in this repository, in CI, in a pull request, or in chat.

## 1. Create the key offline

On a machine that is not this repository and not CI:

```bash
openssl genpkey -algorithm ED25519 -out daisy-training-root.pkcs8.pem
openssl pkey -in daisy-training-root.pkcs8.pem -pubout -out daisy-training-root.spki.pem
```

Keep `daisy-training-root.pkcs8.pem` offline with the owner. Copy only the public key into the trust root.

## 2. Install the public key

Copy the public key into the trust root under a key id:

```bash
cp daisy-training-root.spki.pem training/daisy-smollm2/trust-root/<key-id>.spki.pem
```

The verifier loads only files named `<key-id>.spki.pem`. A private key in that directory is a defect.

## 3. Sign an authorization

The signed record uses schema `daisy-training-authorization/v1`. The signature covers canonical JSON of every field except `signature`: object keys sorted, no extra whitespace. The signature is Ed25519, base64.

Required fields for the first-party stack:

- `schema`: `daisy-training-authorization/v1`
- `keyId`: the installed public-key filename stem
- `scope`: exactly `optimizer-update`
- `approver`: the human who controls the private key
- `tenant`: `iamfather420-ctrl/Full-Build`
- `documentId`: `daisy-first-party-language-model`
- `sourceSha256`: the SHA-256 the trainer recomputes for the admitted corpus identity
- `issuedAt` and `expiresAt`: ISO-8601 timestamps; `expiresAt` must still be in the future at the optimizer step

Sign offline with the existing canonicalization rules in `training/daisy-smollm2/verify-authorization.mjs`. Put the signed record in `training/daisy-first-party/authorization-gate.json` under `authorization`. Do not commit the private key.

A nonempty signature string without a trusted public key is not authorization. An agent, a workflow, or a manifest flag is not an approver.

## 4. What stays blocked until that ceremony

- Building the real tokenizer vocabulary from the admitted corpus
- Loading admitted corpus bytes for training
- Any optimizer step on corpus data

Synthetic smoke tests do not need a signature because they do not read the corpus.

## 5. Revocation and loss

Revocation uses schema `daisy-training-revocation/v1`, signed by a currently trusted key. If the private key is lost or exposed, delete its public key from the trust root. That returns the stack to fail-closed. There is no break-glass key.
