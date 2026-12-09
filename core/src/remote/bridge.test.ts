import assert from "node:assert/strict";
import { test } from "node:test";
import { connectCore } from "../rpc-client.js";
import { controlPlane } from "./api.js";
import { serveRemoteCore } from "./bridge.js";
import { startFakeRelay } from "./fake-relay.test-helper.js";
import { nodeFetch } from "./net.js";

test("lilac connect reports an offline environment as offline, not as a failed project", async () => {
  const relay = await startFakeRelay();
  const app = relay.addMachine("my-mac");
  const api = controlPlane({ server: relay.origin, token: app.token, fetch: nodeFetch });
  const bridge = await serveRemoteCore({ api, environment: "mach_9", project: "/p" });
  try {
    const client = await connectCore(bridge.url);
    await assert.rejects(client.call("health"), /^Error: The environment went offline\.$/);
  } finally {
    await bridge.close();
    await relay.close();
  }
});
