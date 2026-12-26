# Native SOLVEX Mobile OIDC redirect

The public native Android client uses the existing Kinetic mobile OIDC endpoints:

- `GET /api/mobile-auth/config`
- `POST /api/mobile-auth/token-exchange`
- `GET /api/auth/tenant-session`
- `POST /api/mobile-auth/logout`

The native client uses authorization-code + PKCE, state and nonce. It binds a temporary callback listener only to loopback and does not expose a callback server on the LAN.

## Configuration

Set the following non-secret value on the Kinetic Render service:

```text
MOBILE_OIDC_REDIRECT_URI=http://127.0.0.1:49152/callback
```

Register that exact redirect URI against the existing public OIDC client at the identity provider. The provider must allow the loopback URI. The API returns `redirect_uri` in the public mobile config only when it matches the fixed loopback host, port and path. Missing or invalid configuration is omitted; the Android app then fails closed and does not start sign-in.

No client secret is shipped in the APK. The app sends the authorization code, PKCE verifier, redirect URI, state and nonce to Kinetic for server-side exchange. Kinetic verifies the OIDC response and active tenant membership before returning the SOLVEX session token.

The redirect URI is public metadata, not a credential. Do not place client secrets, private keys, or session tokens in the APK or repository.
