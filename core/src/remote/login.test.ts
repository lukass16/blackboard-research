import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { readCredential } from "./account.js";
import { controlPlane } from "./api.js";
import { startFakeRelay } from "./fake-relay.test-helper.js";
import { login } from "./login.js";
import { nodeFetch } from "./net.js";

test("login shows the short code, waits for approval, and saves this machine's token", async () => {
  const relay = await startFakeRelay();
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-login-"));
  try {
    const shown: string[] = [];
    let polls = 0;
    const result = await login({
      dir,
      server: relay.origin,
      api: controlPlane({ server: relay.origin, fetch: nodeFetch }),
      client: "cli",
      show: (start) => shown.push(start.userCode, start.verificationUrl),
      // The person approves in the browser after the second poll.
      sleep: async () => {
        if (++polls === 2) relay.approveLogins();
      },
    });
    assert.deepEqual(shown, ["BCDF-GHJK", `${relay.origin}/device`]);
    const saved = await readCredential(dir, relay.origin, {});
    assert.equal(saved?.machineId, result.machineId);
    // The saved token works.
    const me = await controlPlane({ server: relay.origin, token: saved?.token, fetch: nodeFetch }).me();
    assert.equal(me.machineId, result.machineId);
  } finally {
    await relay.close();
  }
});
