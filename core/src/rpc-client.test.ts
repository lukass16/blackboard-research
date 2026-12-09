import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { WebSocketServer } from "ws";
import { connectCore } from "./rpc-client.js";

test("a call fails with the relay's reason when the socket closes instead of hanging", async () => {
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await new Promise((resolve) => server.once("listening", resolve));
  server.on("connection", (socket) =>
    socket.once("message", () => socket.close(4012, "core_failed: uv is missing")),
  );
  try {
    const client = await connectCore(`ws://127.0.0.1:${(server.address() as AddressInfo).port}`);
    await assert.rejects(client.call("health"), /could not open the project\. core_failed: uv is missing/);
    await assert.rejects(client.call("health"), /could not open the project/);
  } finally {
    server.close();
  }
});
