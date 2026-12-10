import * as client from "openid-client";
import crypto from "crypto";
import { type Request, type Response } from "express";
import type { AuthUser } from "../../../../lib/api-zod/src/generated/types/authUser.js";

export const ISSUER_URL = process.env.OIDC_ISSUER_URL ?? "";
export const OIDC_CLIENT_ID = process.env.OIDC_CLIENT_ID ?? "";
export const SESSION_COOKIE = "sid";
export const SESSION_TTL = 7 * 24 * 60 * 60 * 1000;

/** Load the shared auth database only when a session operation actually needs it.
 * Serverless enterprise readiness and unauthenticated requests must boot without
 * the optional shared SOLVEX_AUTH_DATABASE_URL; authenticated requests still fail closed.
 */
async function getAuthSql() {
  const { authSql } = await import("../../../../packages/db/src/index.js");
  return authSql;
}

export interface SessionData {
  user: AuthUser;
  access_token: string;
  /** OIDC ID token retained only to authenticate RP-initiated logout. */
  id_token?: string;
  refresh_token?: string;
  expires_at?: number;
  tenant_claims: Record<string, unknown>;
  tenant_token: string;
  /** Original OIDC issuer subject; distinct from the internal database user id. */
  oidc_subject: string;
}

let oidcConfig: client.Configuration | null = null;

export async function getOidcConfig(): Promise<client.Configuration> {
  if (!ISSUER_URL || !OIDC_CLIENT_ID) {
    throw new Error("OIDC_ISSUER_URL and OIDC_CLIENT_ID must be configured for authentication.");
  }
  if (!oidcConfig) {
    oidcConfig = await client.discovery(new URL(ISSUER_URL), OIDC_CLIENT_ID, undefined, client.None());
  }
  return oidcConfig;
}

export async function createSession(data: SessionData): Promise<string> {
  const sid = crypto.randomBytes(32).toString("hex");
  const expires = new Date(Date.now() + SESSION_TTL);
  const sql = await getAuthSql();
  await sql`
    WITH session_context AS MATERIALIZED (
      SELECT set_config('app.session_sid', ${sid}, true) AS sid
    )
    INSERT INTO solvex_auth.auth_sessions (sid, sess, expire)
    SELECT ${sid}, ${JSON.stringify(data)}::jsonb, ${expires.toISOString()}::timestamptz
      FROM session_context
  `;
  return sid;
}

export async function getSession(sid: string): Promise<SessionData | null> {
  if (!/^[a-f0-9]{64}$/.test(sid)) return null;
  const sql = await getAuthSql();
  const rows = await sql`
    -- Evaluate the RLS session context before scanning the protected table.
    -- A plain CROSS JOIN can let PostgreSQL evaluate the table scan first,
    -- making the policy see an empty app.session_sid and hiding a valid row.
    WITH session_context AS MATERIALIZED (
      SELECT set_config('app.session_sid', ${sid}, true) AS sid
    )
    SELECT session_row.sess, session_row.expire
      FROM session_context
      CROSS JOIN LATERAL (
        SELECT s.sess, s.expire
          FROM solvex_auth.auth_sessions s
         WHERE s.sid = session_context.sid
         LIMIT 1
      ) AS session_row
  `;
  const row = rows[0] as { sess: Record<string, unknown>; expire: Date | string } | undefined;
  if (!row || new Date(row.expire) < new Date()) {
    if (row) await deleteSession(sid);
    return null;
  }
  return row.sess as unknown as SessionData;
}

export async function updateSession(sid: string, data: SessionData): Promise<void> {
  if (!/^[a-f0-9]{64}$/.test(sid)) throw new Error("Invalid session identifier.");
  const expires = new Date(Date.now() + SESSION_TTL);
  const sql = await getAuthSql();
  await sql`
    WITH session_context AS MATERIALIZED (
      SELECT set_config('app.session_sid', ${sid}, true) AS sid
    ),
    target_session AS MATERIALIZED (
      SELECT session_row.sid
        FROM session_context
        CROSS JOIN LATERAL (
          SELECT s.sid
            FROM solvex_auth.auth_sessions s
           WHERE s.sid = session_context.sid
           LIMIT 1
        ) AS session_row
    )
    UPDATE solvex_auth.auth_sessions
       SET sess = ${JSON.stringify(data)}::jsonb,
           expire = ${expires.toISOString()}::timestamptz
      FROM target_session
     WHERE solvex_auth.auth_sessions.sid = target_session.sid
  `;
}

export async function deleteSession(sid: string): Promise<void> {
  if (!/^[a-f0-9]{64}$/.test(sid)) return;
  const sql = await getAuthSql();
  await sql`
    WITH session_context AS MATERIALIZED (
      SELECT set_config('app.session_sid', ${sid}, true) AS sid
    ),
    target_session AS MATERIALIZED (
      SELECT session_row.sid
        FROM session_context
        CROSS JOIN LATERAL (
          SELECT s.sid
            FROM solvex_auth.auth_sessions s
           WHERE s.sid = session_context.sid
           LIMIT 1
        ) AS session_row
    )
    DELETE FROM solvex_auth.auth_sessions
     USING target_session
     WHERE solvex_auth.auth_sessions.sid = target_session.sid
  `;
}

export async function clearSession(res: Response, sid?: string): Promise<void> {
  if (sid) await deleteSession(sid);
  res.clearCookie(SESSION_COOKIE, { httpOnly: true, secure: true, sameSite: "lax", path: "/" });
}

export function getSessionId(req: Request): string | undefined {
  const authHeader = req.headers["authorization"];
  if (authHeader?.startsWith("Bearer ")) return authHeader.slice(7);
  return req.cookies?.[SESSION_COOKIE];
}
