import test from "node:test";
import assert from "node:assert/strict";
import { getMobileOidcRedirectUri } from "./auth_native.js";

test("native OIDC redirect accepts only the configured fixed loopback callback", () => {
  assert.equal(getMobileOidcRedirectUri("http://127.0.0.1:49152/callback"), "http://127.0.0.1:49152/callback");
  assert.equal(getMobileOidcRedirectUri(undefined), null);
  assert.equal(getMobileOidcRedirectUri(""), null);
  assert.equal(getMobileOidcRedirectUri("http://localhost:49152/callback"), null);
  assert.equal(getMobileOidcRedirectUri("http://127.0.0.1:49153/callback"), null);
  assert.equal(getMobileOidcRedirectUri("http://127.0.0.1:49152/other"), null);
  assert.equal(getMobileOidcRedirectUri("https://127.0.0.1:49152/callback"), null);
  assert.equal(getMobileOidcRedirectUri("http://127.0.0.1:49152/callback?next=https://evil.example"), null);
});
