import assert from "node:assert/strict";
import { test } from "node:test";
import { app } from "./kinetic-server";

test("Kinetic mounts the existing OIDC auth router and exposes unauthenticated session state safely", async () => {
  const server = app.listen(0, "127.0.0.1");
  try {
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const response = await fetch(`http://127.0.0.1:${address.port}/api/auth/user`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { user: null });
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});
