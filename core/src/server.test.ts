import assert from "node:assert/strict";
import { test } from "node:test";
import WebSocket from "ws";
import { type Handlers, startServer } from "./server.js";

/** Does the server accept a WebSocket handshake carrying this `Origin`? `undefined` sends none. */
async function connects(url: string, origin?: string) {
  const socket = new WebSocket(url, origin === undefined ? {} : { origin });
  return new Promise<boolean>((resolve) => {
    socket.once("open", () => {
      socket.close();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });
}

test("the desktop app's pages can connect, other web pages cannot", async () => {
  const server = startServer(
    { health: () => ({ pid: 1, project: ".", protocol: 1 }) } as Partial<Handlers> as Handlers,
    0,
  );
  const url = await server.listening;
  try {
    // Chromium sends exactly `file://` for the packaged app's page (checked against real Electron).
    assert.equal(await connects(url, "file://"), true);
    assert.equal(await connects(url, "null"), true);
    // `pnpm dev`: the Vite dev server.
    assert.equal(await connects(url, "http://localhost:5173"), true);
    assert.equal(await connects(url, "http://127.0.0.1:5173"), true);
    // A Node client sends no Origin at all.
    assert.equal(await connects(url), true);

    assert.equal(await connects(url, "https://evil.example"), false);
    assert.equal(await connects(url, "http://localhost.evil.example"), false);
    assert.equal(await connects(url, "file://evil"), false);
  } finally {
    await server.close();
  }
});
