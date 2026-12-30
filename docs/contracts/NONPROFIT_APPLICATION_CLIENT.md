# Nonprofit application contract for uarefake.com

The public form on uarefake.com submits to the hidden backend. Approval is never automatic.

## Public submit

`POST /public/nonprofit-applications`

Allowed browser origins: `https://uarefake.com`, `https://www.uarefake.com`.

JSON body:

- `organizationLegalName`
- `country` (ISO 3166-1 alpha-2)
- `registrationId` (for example a US EIN)
- `website` (optional HTTPS URL)
- `contactName`
- `contactEmail`
- `missionSummary`
- `intendedUse`
- `proofDocument` optional `{ fileName, contentType, contentBase64 }` using the same size/type limits as supporting documents
- `companyWebsite` honeypot; a filled value is acknowledged without creating a usable application

Success: `202` with `applicationId`, `statusToken`, `status: "SUBMITTED"`.

## Public status

`GET /public/nonprofit-applications/:applicationId/status?statusToken=...`

Returns only `applicationId`, `status`, and a rejection reason when rejected. Contact PII is not returned.

## Admin review

OWNER/ADMIN tenant session:

- `GET /api/enterprise/nonprofit/applications`
- `POST /api/enterprise/nonprofit/applications/:applicationId/review` `{ decision, reason, tenantId, expiresAt? }`
- `POST /api/enterprise/nonprofit/entitlements/:entitlementId/revoke` `{ reason }`
- `POST /api/enterprise/nonprofit/entitlements/:entitlementId/renew` `{ expiresAt }`

An approved entitlement sets the tenant charge to 0 with rationale `approved nonprofit entitlement <id>`. The marketplace listed price stays unchanged. The entitlement does not grant execution, publication, guest execution, or any other gate bypass.
