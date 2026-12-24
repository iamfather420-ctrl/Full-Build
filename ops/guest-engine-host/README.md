# SOLVEX dedicated guest Docker Engine host

This directory provisions the **execution host**, not the SOLVEX runner API. It is deliberately separate from the Render service blueprint.

## Cost and placement

- No cloud VM, subscription, Render plan, or paid infrastructure is created by this repository code.
- Run this on an already available, dedicated Ubuntu 24.04 machine.
- Do not run it on Kinetic, the enterprise worker, the independent verifier, the terminal, or a host carrying unrelated containers.
- The host must remain powered on and reachable for the runner to be continuously available. This bootstrap does not provision hardware or a cloud account.

## What the bootstrap configures

- Docker Engine installed from the Ubuntu package repository and managed by systemd.
- A dedicated remote Docker API on TCP 2376 with mandatory mutual TLS.
- A host-generated CA, server certificate, and separate runner client certificate.
- A narrow UFW source-CIDR rule; UFW must already be active and SSH access must already be secured.
- A pinned guest sandbox image pulled and verified by its exact SHA-256 digest reference.
- A stable Docker Engine ID written to /etc/solvex-guest-engine-id.
- The Docker daemon is not configured with an unauthenticated TCP listener.

The script refuses non-Ubuntu-24.04 systems, non-dedicated hosts without an explicit confirmation flag, broad /0 firewall ranges, existing Docker containers, a port-2376 collision, existing SOLVEX PKI files, and mutable image tags.

## Provision

First prepare a fresh, dedicated Ubuntu 24.04 host. Confirm that UFW is active and that your SSH access is explicitly allowed before running this script. Determine the narrow source CIDR from which the private guest-runner service will connect. Do not use 0.0.0.0/0 or ::/0.

Set these values in the host's root shell (substitute your actual endpoint, narrow runner source CIDR, and the published immutable sandbox image digest):

\`\`\`bash
export SOLVEX_GUEST_ENGINE_DEDICATED=YES
export SOLVEX_ENGINE_ADVERTISE_HOST=guest-engine.example.internal
export SOLVEX_GUEST_RUNNER_CLIENT_CIDR=203.0.113.10/32
export SOLVEX_GUEST_SANDBOX_IMAGE=ghcr.io/iamfather420-ctrl/solvex-guest-sandbox@sha256:<64-hex-digest>
bash ops/guest-engine-host/bootstrap-ubuntu-24.04.sh
\`\`\`

The documentation values above are placeholders, not usable production addresses or digests.

## Runner-side values

After a successful bootstrap, configure the private guest-runner service with:

- DOCKER_HOST=tcp://<advertised-host>:2376
- DOCKER_TLS_VERIFY=1
- DOCKER_CERT_PATH=<read-only-mounted-client-certificate-directory>
- SOLVEX_GUEST_DOCKER_ENGINE_ID=<value-from-/etc/solvex-guest-engine-id>
- SOLVEX_GUEST_SANDBOX_IMAGE=<same-exact-digest>
- SOLVEX_GUEST_SANDBOX_ALLOWED_IMAGES=<same-exact-digest>

The client certificate directory is /root/solvex-guest-engine/client. It contains the runner's ca.pem, cert.pem, and key.pem. Transfer these files to the runner's secret/mount mechanism over a secure channel and mount them read-only. Do not paste private keys into chat, commit them, or place them in logs.

**Never transfer** /root/solvex-guest-engine/ca-key.pem, /etc/docker/solvex-certs/server-key.pem, or the host's server certificate private material to the runner. Keep the CA signing key and Docker server private key on the host.

## Acceptance checks

From the host:

\`\`\`bash
systemctl is-active docker
docker info --format '{{.ID}}'
docker image inspect "$SOLVEX_GUEST_SANDBOX_IMAGE"
ufw status
\`\`\`

From the private runner network, use the mounted mTLS client certificate to run Docker's read-only version and info API calls. Confirm that the returned Engine ID exactly matches /etc/solvex-guest-engine-id, and that the exact sandbox digest is already present. Then run the guest runner's real sandbox self-test and require /healthz to report EXECUTION_VERIFIED with executionProbe=PASS.

A successful host bootstrap is **not** a customer execution receipt. Keep SOLVEX_GUEST_EXECUTION_ENABLED disabled until the runner readiness probe, positive/negative isolation tests, tenant/replay tests, and signed receipt verification all pass. The Stage 4 guest receipt remains distinct from the 21 pipeline stage receipts.
