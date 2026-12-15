# Owner-operated Daisy training authorization

This procedure does not trust a key and does not sign anything. Run it on a machine you control. Do not paste the private key into chat, CI, Manus, or this repository.

The unsigned request `trust-root/daisy-open-language-corpus-request.json` is not a gate. Its `signature` is null. The trainer accepts only a separate gate file whose `authorization` object uses schema `daisy-training-authorization/v1`.

Required binding, already checked against the corpus file:

| Field | Value |
|---|---|
| documentId | `daisy-open-language-corpus` |
| sourceSha256 | `6234b8bed7fa032b95dc7abe3bd2e24a6aed02bf201a67a3a022189f049acec3` |
| tenant | `iamfather420-ctrl/Full-Build` |
| scope | `optimizer-update` |
| schema | `daisy-training-authorization/v1` |
| operation | `daisy-model-training` |
| algorithm | `Ed25519` |

`approver`, `keyId`, `authorizationId`, `issuedAt`, and `expiresAt` are yours. An agent is not an approver.

## 1. Generate the key outside the repo

```
mkdir -p "$HOME/secrets"
openssl genpkey -algorithm ED25519 -out "$HOME/secrets/daisy-training-root.pkcs8.pem"
chmod 600 "$HOME/secrets/daisy-training-root.pkcs8.pem"
openssl pkey -in "$HOME/secrets/daisy-training-root.pkcs8.pem" -pubout -out "$HOME/secrets/daisy-training-root.spki.pem"
openssl pkey -pubin -in "$HOME/secrets/daisy-training-root.spki.pem" -text -noout
```

The key id is the public-key filename without `.spki.pem`. The example id is `daisy-training-root`. Use a different filename if you want a different id, and pass that same stem as `--key-id`.

## 2. Install only the public key

From the repository root:

```
cp "$HOME/secrets/daisy-training-root.spki.pem" training/daisy-smollm2/trust-root/daisy-training-root.spki.pem
git add training/daisy-smollm2/trust-root/daisy-training-root.spki.pem
git commit -m "Install the Daisy training trust public key"
```

That commit is the trust-establishment step. Until it is reviewed, the key is not a project trust anchor. Do not `git add` the PKCS#8 file. `trust-root/.gitignore` ignores `*.pkcs8.pem` and `*.key`, not `*.spki.pem`.

## 3. Confirm the dataset pin

```
node training/daisy-smollm2/sign-training-authorization.mjs --check-dataset
```

This prints the SHA-256 and exits 2 if the corpus file is not `6234b8bed7fa032b95dc7abe3bd2e24a6aed02bf201a67a3a022189f049acec3`. It does not sign.

## 4. Sign on your machine

The verifier signs canonical JSON: object keys sorted at every level, no extra whitespace, `signature` omitted. The encoding is Ed25519, then standard base64. `node:crypto` `sign(null, canonicalBytes, privateKey)` is what `signRecord` does. Do not use `openssl dgst` on the gate file.

Pick an `issuedAt` no more than five minutes ahead of the verifier clock and an `expiresAt` after the training window. Both are checked again on every optimizer step.

```
node training/daisy-smollm2/sign-training-authorization.mjs \
  --private-key "$HOME/secrets/daisy-training-root.pkcs8.pem" \
  --key-id daisy-training-root \
  --approver "Your Name" \
  --authorization-id daisy-open-language-2026-12-15 \
  --issued-at 2026-12-15T14:30:00.000Z \
  --expires-at 2026-12-16T14:30:00.000Z \
  --out training/daisy-smollm2/daisy-open-language-gate.json
```

The script refuses a private key inside the repo, a public-key path, the Library of Congress gate, and any output under `trust-root/`. The gate it writes has `authorization` plus `"revocations": []`.

## 5. Verify before training

```
node training/daisy-smollm2/verify-authorization.mjs gate \
  --gate training/daisy-smollm2/daisy-open-language-gate.json \
  --trust training/daisy-smollm2/trust-root \
  --document-id daisy-open-language-corpus \
  --source-sha256 6234b8bed7fa032b95dc7abe3bd2e24a6aed02bf201a67a3a022189f049acec3 \
  --tenant iamfather420-ctrl/Full-Build
```

Exit 0 and no stderr means the installed public key accepts this signature for this document, dataset, and tenant, the scope is `optimizer-update`, and the record is inside its time window. The trainer recomputes the dataset hash itself. A matching gate still does not authorize a different file.

Then confirm the negative cases still fail. Use copies. Do not delete your only public key until you have it outside the repo.

| Check | How | Expected stderr |
|---|---|---|
| Trusted key recognized | Command above, with `<key-id>.spki.pem` present | none, exit 0 |
| Dataset hash | `--source-sha256` changed by one character | `Authorization source digest does not match.` |
| Document id | `--document-id other-document` | `Authorization document id does not match.` |
| Tenant | `--tenant unauthorized-actor` | `Authorization tenant or actor is not allowed.` |
| Missing key | Rename the `.spki.pem` aside, then rerun | `Trusted verification key is unavailable.` |
| Forged signature | Flip one character inside `authorization.signature` | `Authorization signature is forged or untrusted.` |
| Expired | `--now 2099-01-01T00:00:00.000Z` on the verify command | `Authorization is expired.` |
| Wrong key id | `keyId` in the record does not match the filename stem | `Authorization signature is forged or untrusted.` |
| LOC gate reused | Point `--gate` at `sources/loc-english-grammar-source-collection/manifests/learning-engine-gate-2026-11-27.json` | not a Daisy grant |

Scope is fixed by the script to `optimizer-update`. Any other scope is rejected with `Authorization scope does not permit an optimizer update.`

Revocation is a second signed object, schema `daisy-training-revocation/v1`, with the same `documentId`, `sourceSha256`, `tenant`, and `keyId`, plus `revokedAt`. Put it in the gate file's `revocations` array. A revocation signed by a trusted key stops the next optimizer step. An unsigned revocation is ignored, which does not grant access.

The Library of Congress gate and the SOLVEX oracle signer are different systems. Do not point `DAISY_LEARNING_GATE` at either.

## 6. Training, only after the checks above

```
DAISY_LM_TRAIN_FILE=training/daisy-corpus/datasets/language-model-corpus.jsonl \
DAISY_LEARNING_GATE=training/daisy-smollm2/daisy-open-language-gate.json \
DAISY_OUTPUT_DIR=artifacts/daisy-smollm2-open-language \
DAISY_REQUIRE_CUDA=false \
python3 training/daisy-smollm2/train_text.py
```

Do not run that command until section 5 exits 0. This repository copy has not installed a public key and has not created the gate.
