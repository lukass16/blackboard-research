import { WebSocketServer } from "ws";
import { timed } from "./open-timing.js";
import { parseCorePort } from "./port.js";
import type { Methods, Notifications } from "./protocol.js";

export type Handlers = {
  [M in keyof Methods]: (
    params: Methods[M]["params"],
  ) => Methods[M]["result"] | Promise<Methods[M]["result"]>;
};

/**
 * WebSockets ignore CORS, so any web page could dial localhost. Only our own UI may talk to a core:
 * no Origin (a Node client), the packaged app's pages (Chromium sends "file://" for a page loaded from
 * disk, "null" in some sandboxed cases), or the Vite dev server on localhost.
 */
export function isLocalUiOrigin(origin: string | undefined) {
  return (
    !origin ||
    origin === "file://" ||
    origin === "null" ||
    /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)
  );
}

/** Serves `handlers` as JSON-RPC over WebSocket; `notify` pushes to every connected UI. */
export function startServer(handlers: Handlers, port = parseCorePort().port) {
  // Localhost only: the core owns files and processes, so it must not be reachable from the network.
  const server = new WebSocketServer({
    host: "127.0.0.1",
    port,
    verifyClient: ({ origin }: { origin: string }) => isLocalUiOrigin(origin),
  });
  const listening = new Promise<string>((resolve, reject) => {
    server.once("listening", () => {
      const address = server.address();
      const actual = typeof address === "object" && address ? address.port : port;
      const url = `ws://127.0.0.1:${actual}`;
      if (port !== 0) console.log(`lilac core listening on ${url}`);
      resolve(url);
    });
    server.once("error", reject);
  });

  server.on("connection", (socket) => {
    socket.on("message", async (data) => {
      let request: { id?: number; method?: string; params?: unknown };
      try {
        request = JSON.parse(data.toString());
      } catch {
        socket.send(
          JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }),
        );
        return;
      }
      const handler = handlers[request.method as keyof Methods] as ((params: unknown) => unknown) | undefined;
      let reply: object;
      try {
        reply = handler
          ? { result: (await timed(`rpc ${request.method}`, () => handler(request.params))) ?? null }
          : { error: { code: -32601, message: `Method not found: ${request.method}` } };
      } catch (error) {
        reply = { error: { code: -32000, message: String(error) } };
      }
      socket.send(JSON.stringify({ jsonrpc: "2.0", id: request.id, ...reply }));
    });
  });

  return {
    listening,
    notify<N extends keyof Notifications>(method: N, params: Notifications[N]) {
      const message = JSON.stringify({ jsonrpc: "2.0", method, params });
      for (const client of server.clients) client.send(message);
    },
    close() {
      for (const client of server.clients) client.close();
      return new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    },
  };
}
