# SOLVEX Provenance & Timeline Engine

## Purpose

An internal research and evidence-preservation subsystem. It reconstructs public, source-backed histories of software products and organizations and compares them with an authorized SOLVEX development baseline.

SOLVEX is not marketed or disclosed as the customer-facing product. This subsystem is internal only.

## Current implementation slice

- Typed source/event contracts in `src/provenance/types.ts`.
- Event validation, canonical SHA-256 record digests, timeline reconstruction, conflict retention, and conservative timeline comparison in `src/provenance/timeline.ts`.
- Tests cover date precision, untrusted URLs, missing dates, conflicting source dates, and the rule that similarity/chronology never proves ownership or infringement.
- Source adapters are interfaces only. No crawler, scheduler, external network fetcher, database persistence, or production monitoring is claimed by this commit.

## Data model

Each event records:
- Stable event and subject IDs.
- Event type, title, optional description and structured facts.
- Event date and publication date separately.
- Observation/retrieval timestamp.
- Source class, canonical HTTPS URL, publisher, and optional publisher organization.
- SHA-256 of captured source content and optional immutable snapshot reference.
- Normalized event date precision and a deterministic record digest.

Observation time is never substituted for an unknown event date. Conflicting dates from different sources remain visible in the reconstructed timeline.

## Source acquisition requirements

Future adapters must:
- Use only publicly accessible sources and documented provider APIs/feeds where available.
- Honor terms, robots policies where applicable, rate limits, and attribution/licensing requirements.
- Reject private-network, loopback, link-local, and metadata-service destinations; revalidate DNS and redirect targets to prevent SSRF.
- Use HTTPS, bounded response sizes, timeouts, content-type allowlists, and per-host concurrency limits.
- Never bypass authentication, paywalls, CAPTCHAs, access controls, or technical restrictions.
- Persist raw capture bytes or a permitted archive reference plus content hash, retrieval timestamp, response metadata, and adapter identity.
- Keep source claims distinct from independently established facts.

## Analysis rules

Timeline order, shared event types, feature resemblance, or architecture similarity are research signals only. They do not establish copying, access, ownership, or infringement. Each report must preserve supporting and disconfirming evidence, uncertainty, source dates, and alternative explanations.

A future rights review must establish the actual rights holder, chain of title, relevant license/contract terms, and legally relevant conduct. Automated output must not issue legal conclusions.

## Authority boundary

The engine may discover, compare, preserve, and prepare internal review packets. It must not log into third-party systems, obtain private assets, modify or disable external systems, send accusations, issue takedowns, transfer assets, or initiate legal/commercial actions. All consequential external actions require explicit human authorization and a documented lawful basis.

A symbolic $0.25 offer may be drafted only for assets or rights SOLVEX is verified and authorized to license or transfer.

## Integration constraints

- Keep this subsystem separate from the existing 21-stage SOLVEX problem-processing pipeline.
- Reuse approved enterprise identity, tenant isolation, persistence, audit, and worker boundaries when integration begins.
- Never alter the canonical 21 stages, 46 gates, 54 nodes, or 120-paradox catalog to add this subsystem.
- No scheduled/live operation claim until adapters, scheduler/worker, persistence, monitoring, and production health checks are deployed and independently verified.

## Next implementation steps

1. Add a source-adapter registry and safe HTTP acquisition layer with SSRF/redirect protections.
2. Add tenant-scoped persistence and append-only capture receipts.
3. Add a versioned SOLVEX baseline importer from authorized repository history and artifacts.
4. Add explainable overlap analysis with source-level citations and disconfirming evidence.
5. Add a human rights-review queue; keep all external actions disabled by default.
6. Add scheduled execution, alerting, retention, and operator reporting after infrastructure readiness review.

## Safe acquisition primitive

The first bounded fetch primitive is implemented in `src/provenance/source-acquisition.ts`. It requires an explicit hostname allowlist, HTTPS, no URL credentials, public DNS answers, manually validated redirects, bounded response bytes, bounded timeout, and a fixed User-Agent. It returns the captured bytes and SHA-256 digest. This is a safety primitive, not a crawler or scheduler. Production deployments must also enforce outbound egress restrictions and must not pass arbitrary user-supplied hosts as the allowlist.
