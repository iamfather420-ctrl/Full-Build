import * as oidc from "openid-client";
import { Router, type IRouter, type Request, type Response } from "express";
import {
  GetCurrentAuthUserResponse,
  ExchangeMobileAuthorizationCodeBody,
  ExchangeMobileAuthorizationCodeResponse,
  LogoutMobileSessionResponse,
} from "../../../../lib/api-zod/src/generated/api_native.js";
import { trustedPublicOrigin } from "../../../../src/api/publicOrigin.js";
import type { OidcTenantIdentity } from "../../../../packages/db/src/index.js";
import {
  clearSession, getOidcConfig, getSessionId, getSession, createSession, deleteSession,
  SESSION_COOKIE, SESSION_TTL, ISSUER_URL, OIDC_CLIENT_ID, type SessionData,
} from "../lib/auth.js";

const OIDC_COOKIE_TTL = 10 * 60 * 1000;
const router: IRouter = Router();

export function getMobileOidcRedirectUri(value: string | undefined): string | null {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" ||
        url.port !== "49152" || url.pathname !== "/callback" ||
        url.search || url.hash || url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function getOrigin(req: Request): string {
  return trustedPublicOrigin({
    host: req.headers.host,
    "x-forwarded-host": req.headers["x-forwarded-host"],
  });
}
function setSessionCookie(res: Response, sid: string) {
  res.cookie(SESSION_COOKIE, sid, { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: SESSION_TTL });
}
function setOidcCookie(res: Response, name: string, value: string) {
  res.cookie(name, value, { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: OIDC_COOKIE_TTL });
}
function clearOidcCookie(res: Response, name: string) {
  res.clearCookie(name, { httpOnly: true, secure: true, sameSite: "lax", path: "/" });
}
function getSafeReturnTo(value: unknown): string {
  return typeof value === "string" && value.startsWith("/") && !value.startsWith("//") ? value : "/";
}

router.get("/auth/user", (req: Request, res: Response) => {
  res.json(GetCurrentAuthUserResponse.parse({ user: req.isAuthenticated() ? req.user : null }));
});

router.get("/auth/tenant-session", (req: Request, res: Response) => {
  if (!req.isAuthenticated() || !req.tenantClaims || !req.tenantToken) {
    res.status(401).json({ user: null, tenant: null });
    return;
  }
  res.setHeader("Cache-Control", "no-store");
  res.json({ user: req.user, tenant: req.tenantClaims, signed_token: req.tenantToken });
});

/**
 * Public OIDC metadata for first-party native/workspace clients.
 * This intentionally exposes only authorization parameters that are public
 * in an OAuth authorization request; no client secret, token, or tenant data
 * is returned. Mobile clients still exchange the authorization code here,
 * where the API validates PKCE, state, nonce, issuer, and active membership.
 */
router.get("/mobile-auth/config", async (_req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Pragma", "no-cache");
  try {
    const config = await getOidcConfig();
    const authorizationEndpoint = config.serverMetadata().authorization_endpoint;
    const resource = process.env.OIDC_RESOURCE_URL?.trim() ?? "";
    const redirectUri = getMobileOidcRedirectUri(process.env.MOBILE_OIDC_REDIRECT_URI);
    if (!authorizationEndpoint || !resource) {
      res.status(503).json({ state: "MOBILE_OIDC_CONFIG_UNAVAILABLE" });
      return;
    }
    res.status(200).json({
      issuer: ISSUER_URL,
      client_id: OIDC_CLIENT_ID,
      authorization_endpoint: authorizationEndpoint,
      resource,
      ...(redirectUri ? { redirect_uri: redirectUri } : {}),
      scope: "openid email profile offline_access",
    });
  } catch {
    res.status(503).json({ state: "MOBILE_OIDC_CONFIG_UNAVAILABLE" });
  }
});

router.get("/login", async (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const config = await getOidcConfig();
    const callbackUrl = `${getOrigin(req)}/api/callback`;
    const state = oidc.randomState();
    const nonce = oidc.randomNonce();
    const codeVerifier = oidc.randomPKCECodeVerifier();
    const codeChallenge = await oidc.calculatePKCECodeChallenge(codeVerifier);
    const resource = process.env.OIDC_RESOURCE_URL;
    if (!resource) throw new Error("OIDC_RESOURCE_URL must identify the protected SolveX API resource.");
    const redirectTo = oidc.buildAuthorizationUrl(config, {
      redirect_uri: callbackUrl, resource, scope: "openid email profile offline_access",
      code_challenge: codeChallenge, code_challenge_method: "S256",
      // Reuse the identity-provider session established by the SOLVEX sign-in page.
      // Forcing prompt=login here asks for the same credentials a second time.
      state, nonce,
    });
    setOidcCookie(res, "code_verifier", codeVerifier);
    setOidcCookie(res, "nonce", nonce);
    setOidcCookie(res, "state", state);
    setOidcCookie(res, "return_to", getSafeReturnTo(req.query.returnTo));
    res.redirect(redirectTo.href);
  } catch (error) {
    req.log?.error({ err: error, requestId: req.id }, "Neon OIDC login could not start");
    if (!res.headersSent) res.status(503).json({ error: "OIDC_LOGIN_UNAVAILABLE", request_id: req.id });
  }
});
router.get("/callback", async (req: Request, res: Response) => {
  try {
  const config = await getOidcConfig();
  const callbackUrl = `${getOrigin(req)}/api/callback`;
  const codeVerifier = req.cookies?.code_verifier;
  const nonce = req.cookies?.nonce;
  const expectedState = req.cookies?.state;
  if (!codeVerifier || !expectedState) {
    // Do not bounce back to /api/login: missing state cookies would create an
    // endless OIDC redirect loop. Stop and let the user restart explicitly.
    req.log.warn({
      hasCodeVerifier: Boolean(codeVerifier),
      hasNonce: Boolean(nonce),
      hasExpectedState: Boolean(expectedState),
    }, "OIDC callback missing browser state cookies");
    for (const name of ["code_verifier", "nonce", "state", "return_to"]) {
      clearOidcCookie(res, name);
    }
    res.status(400).send("Sign-in expired because the browser did not return the login state cookies. Close this tab and start sign-in again.");
    return;
  }
  const currentUrl = new URL(`${callbackUrl}?${new URL(req.url, `http://${req.headers.host}`).searchParams}`);
  let tokens: oidc.TokenEndpointResponse & oidc.TokenEndpointResponseHelpers;
  try {
    tokens = await oidc.authorizationCodeGrant(
      config,
      currentUrl,
      { pkceCodeVerifier: codeVerifier, expectedNonce: nonce, expectedState, idTokenExpected: true },
      { resource: process.env.OIDC_RESOURCE_URL! },
    );
  } catch (error) {
    // An invalid/expired authorization response must never restart login
    // automatically; that behavior causes a rapid browser redirect loop.
    req.log.warn({ err: error }, "OIDC authorization response could not be validated");
    for (const name of ["code_verifier", "nonce", "state", "return_to"]) {
      res.clearCookie(name, { path: "/" });
    }
    res.status(400).send("The sign-in response could not be verified or has expired. Close this tab and start sign-in again.");
    return;
  }
  const returnTo = getSafeReturnTo(req.cookies?.return_to);
  for (const name of ["code_verifier", "nonce", "state", "return_to"]) res.clearCookie(name, { path: "/" });
  const idTokenClaims = tokens.claims();
  const subject = typeof idTokenClaims?.sub === "string" ? idTokenClaims.sub : "";
  if (!subject) {
    res.status(403).json({ error: "The OIDC ID token did not contain a subject." });
    return;
  }
  // Better Auth/Neon returns email profile claims from UserInfo in the
  // authorization-code flow; they are not guaranteed to be in the ID token.
  const userInfo = await oidc.fetchUserInfo(config, tokens.access_token, subject);
  const email = typeof userInfo.email === "string" ? userInfo.email : "";
  if (!email || userInfo.email_verified !== true) {
    req.log.warn({
      hasSubject: true,
      hasEmail: Boolean(email),
      emailVerified: userInfo.email_verified ?? null,
      userInfoClaimKeys: Object.keys(userInfo),
    }, "OIDC UserInfo did not provide a verified email");
    res.status(403).json({ error: "A verified OIDC email is required for tenant access." });
    return;
  }
  const claims = { ...idTokenClaims, ...userInfo };
  let identity: OidcTenantIdentity;
  try {
    const { resolveOidcTenantIdentity } = await import("../../../../packages/db/src/index.js");
    identity = await resolveOidcTenantIdentity(subject, email);
  } catch (error) {
    req.log.warn({ error }, "OIDC login denied: no unique active tenant membership");
    res.status(403).json({ error: "No unique active SolveX tenant membership is assigned to this account." });
    return;
  }
  const now = Math.floor(Date.now() / 1000);
  const sessionData: SessionData = {
    user: { id: identity.user_id, email: identity.email, firstName: identity.display_name, lastName: null, profileImageUrl: null },
    access_token: tokens.access_token, id_token: tokens.id_token, refresh_token: tokens.refresh_token,
    expires_at: tokens.expiresIn() ? now + tokens.expiresIn()! : claims.exp,
    tenant_claims: { user_id: identity.user_id, tenant_id: identity.tenant_id, email: identity.email, role: identity.role },
    tenant_token: identity.signed_token,
      oidc_subject: subject,
  };
  setSessionCookie(res, await createSession(sessionData));
  res.redirect(returnTo);
  } catch (error) {
    // Express 4 does not forward rejected async route handlers to its error
    // middleware. Catch callback failures here so Vercel returns a traceable
    // HTTP response instead of terminating the function invocation.
    req.log.error({ err: error, requestId: req.id }, "Neon OIDC callback failed");
    if (!res.headersSent) {
      res.status(500).json({
        error: "OIDC_CALLBACK_FAILED",
        request_id: req.id,
      });
    }
  }
});
router.get("/logout", async (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store");
  const origin = getOrigin(req);

  // Retain the ID token long enough to authenticate the RP-initiated
  // logout request. The token is never sent to the browser or written to logs.
  const sid = getSessionId(req);
  let idTokenHint: string | undefined;
  try {
    idTokenHint = sid ? (await getSession(sid))?.id_token : undefined;
  } catch (error) {
    req.log?.warn({ err: error, requestId: req.id }, "Could not load OIDC ID token for provider logout");
  }

  // Revoke the SOLVEX session before contacting the identity provider.
  try {
    await clearSession(res, sid);
  } catch (error) {
    // Never leave the browser holding a usable SOLVEX session cookie just
    // because the shared session store could not be reached.
    res.clearCookie(SESSION_COOKIE, { httpOnly: true, secure: true, sameSite: "lax", path: "/" });
    req.log?.error({ err: error, requestId: req.id }, "SOLVEX session revocation failed during logout");
  }

  // Discard any abandoned authorization transaction as part of sign-out.
  for (const name of ["code_verifier", "nonce", "state", "return_to"]) {
    res.clearCookie(name, { path: "/" });
  }

  try {
    const config = await getOidcConfig();
    const endSessionUrl = oidc.buildEndSessionUrl(config, {
      client_id: OIDC_CLIENT_ID,
      ...(idTokenHint ? { id_token_hint: idTokenHint } : {}),
      post_logout_redirect_uri: origin,
    });
    res.redirect(endSessionUrl.href);
  } catch (error) {
    req.log?.error({ err: error, requestId: req.id }, "Neon OIDC logout could not complete");
    // The local SOLVEX cookie has already been cleared. Return to the explicit
    // sign-in screen rather than leaving the user on a broken logout endpoint.
    if (!res.headersSent) res.redirect(303, new URL("/?logged_out=1", origin).href);
  }
});
router.post("/mobile-auth/token-exchange", async (req: Request, res: Response) => {
  const parsed = ExchangeMobileAuthorizationCodeBody.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "Missing or invalid required parameters" }); return; }
  const { code, code_verifier, redirect_uri, state, nonce } = parsed.data;
  try {
    const config = await getOidcConfig();
    const callbackUrl = new URL(redirect_uri);
    callbackUrl.searchParams.set("code", code);
    callbackUrl.searchParams.set("state", state);
    callbackUrl.searchParams.set("iss", ISSUER_URL);
    const tokens = await oidc.authorizationCodeGrant(
      config,
      callbackUrl,
      { pkceCodeVerifier: code_verifier, expectedNonce: nonce ?? undefined, expectedState: state, idTokenExpected: true },
      { resource: process.env.OIDC_RESOURCE_URL! },
    );
    const idTokenClaims = tokens.claims();
    const subject = typeof idTokenClaims?.sub === "string" ? idTokenClaims.sub : "";
    if (!subject) { res.status(401).json({ error: "No subject in ID token" }); return; }
    const userInfo = await oidc.fetchUserInfo(config, tokens.access_token, subject);
    const email = typeof userInfo.email === "string" ? userInfo.email : "";
    if (!email || userInfo.email_verified !== true) {
      req.log.warn({
        hasSubject: true,
        hasEmail: Boolean(email),
        emailVerified: userInfo.email_verified ?? null,
        userInfoClaimKeys: Object.keys(userInfo),
      }, "Mobile OIDC UserInfo did not provide a verified email");
      res.status(403).json({ error: "A verified OIDC email is required for tenant access." });
      return;
    }
    const claims = { ...idTokenClaims, ...userInfo };
    const { resolveOidcTenantIdentity } = await import("../../../../packages/db/src/index.js");
    const identity = await resolveOidcTenantIdentity(subject, email);
    const now = Math.floor(Date.now() / 1000);
    const sessionData: SessionData = {
      user: { id: identity.user_id, email: identity.email, firstName: identity.display_name, lastName: null, profileImageUrl: null },
      access_token: tokens.access_token, id_token: tokens.id_token, refresh_token: tokens.refresh_token,
      expires_at: tokens.expiresIn() ? now + tokens.expiresIn()! : claims.exp,
      tenant_claims: { user_id: identity.user_id, tenant_id: identity.tenant_id, email: identity.email, role: identity.role },
      tenant_token: identity.signed_token,
    };
    res.json(ExchangeMobileAuthorizationCodeResponse.parse({ token: await createSession(sessionData) }));
  } catch (err) {
    req.log.error({ err }, "Mobile token exchange error");
    res.status(500).json({ error: "Token exchange failed" });
  }
});
router.post("/mobile-auth/logout", async (req: Request, res: Response) => {
  const sid = getSessionId(req);
  if (sid) await deleteSession(sid);
  res.json(LogoutMobileSessionResponse.parse({ success: true }));
});
export default router;
