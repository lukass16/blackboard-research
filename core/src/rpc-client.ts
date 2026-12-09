import WebSocket from "ws";
import { parseCorePort } from "./port.js";
import { coreUrlFor, type Methods, type Notifications } from "./protocol.js";
import { closeMessage } from "./remote/wire.js";

type Reply = { id: number; result?: unknown; error?: { message: string } };
type Push = { method: string; params: unknown };

/** Typed JSON-RPC over WebSocket, for the headless CLI and tests. */
export type CoreClient = {
  call<M extends keyof Methods>(method: M, params?: Methods[M]["params"]): Promise<Methods[M]["result"]>;
  on<N extends keyof Notifications>(method: N, listener: (params: Notifications[N]) => void): () => void;
  close(): void;
};

/**
 * The core this process talks to: `LILAC_CORE_URL` (a core on another machine, reached through a tunnel),
 * else a local one on `LILAC_CORE_PORT` or the default port.
 */
export const defaultCoreUrl = () => process.env.LILAC_CORE_URL ?? coreUrlFor(parseCorePort([]).port);

/** Connect to a running core. Rejects when the socket cannot open. */
export async function connectCore(url = defaultCoreUrl()): Promise<CoreClient> {
  const socket = new WebSocket(url);
  await new Promise<void>((resolve, reject) => {
    socket.once("open", () => resolve());
    socket.once("error", reject);
  });

  const pending = new Map<number, (reply: Reply) => void>();
  const listeners = new Set<(push: Push) => void>();
  let nextId = 0;
  let closed: string | undefined;

  function call<M extends keyof Methods>(method: M, params?: Methods[M]["params"]) {
    return new Promise<Methods[M]["result"]>((resolve, reject) => {
      if (closed) return reject(new Error(closed));
      const id = ++nextId;
      pending.set(id, (reply) =>
        reply.error ? reject(new Error(reply.error.message)) : resolve(reply.result as Methods[M]["result"]),
      );
      socket.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
    });
  }

  function on<N extends keyof Notifications>(method: N, listener: (params: Notifications[N]) => void) {
    const onPush = (push: Push) => push.method === method && listener(push.params as Notifications[N]);
    listeners.add(onPush);
    return () => listeners.delete(onPush);
  }

  socket.on("message", (data) => {
    const message = JSON.parse(data.toString());
    if ("id" in message) {
      pending.get(message.id)?.(message);
      pending.delete(message.id);
    } else {
      for (const listener of listeners) listener(message);
    }
  });

  // A relay closes the socket with a reason (the environment went offline, the project failed to open);
  // calls still waiting fail with it instead of hanging.
  socket.on("close", (code, reason) => {
    closed = closeMessage(code, reason.toString()) ?? `The connection to the core closed (${code}).`;
    for (const settle of pending.values()) settle({ id: 0, error: { message: closed } });
    pending.clear();
  });

  return {
    call,
    on,
    close: () => socket.close(),
  };
}
