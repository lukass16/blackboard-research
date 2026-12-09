import type { Methods, Notifications } from "@lilac/core/protocol";
import { useEffect, useState } from "react";
import { resolveCoreUrl } from "./core-url";
import { pageSiteBridge } from "./site/bridge";
import { createPagesCore, isPagesChat } from "./site/pages-core";

/** A live JSON-RPC connection to the core: typed requests plus subscriptions to core pushes. */
export type Core = {
  call<M extends keyof Methods>(method: M, params?: Methods[M]["params"]): Promise<Methods[M]["result"]>;
  on<N extends keyof Notifications>(method: N, listener: (params: Notifications[N]) => void): () => void;
};

type Reply = { id: number; result?: unknown; error?: { message: string } };
type Push = { method: string; params: unknown };

/** How a connection is made: the local address, an optional source of one-time relay addresses, and where the live core goes. */
export type CoreSource = {
  local: string;
  /** A fresh address for the next connection (`undefined`: use `local`). Rejects when the project cannot be reached. */
  streamUrl?: (lastClose?: { code: number; reason: string }) => Promise<string | undefined>;
  onCore: (core: Core | undefined) => void;
};

/**
 * Connects to the chosen core (local by default, see `resolveCoreUrl`) and reports it to `onCore`; `undefined` while
 * it is unreachable. A remote project's core is reached through the relay, with a fresh one-time address from
 * the desktop shell or the site bridge for every connection. Retries quickly at first (a core that is starting is up within a second),
 * then every second, or every few seconds for a remote one.
 */
export function connectCore({ local, streamUrl, onCore }: CoreSource): () => void {
  let socket: WebSocket | undefined;
  let retry: ReturnType<typeof setTimeout>;
  let attempts = 0;
  let stopped = false;
  let lastClose: { code: number; reason: string } | undefined;
  // Local: 100 ms doubling to 1 s. Remote: each try mints a relay ticket, so 1 s doubling to 5 s.
  const later = (remote: boolean) => {
    const step = 2 ** attempts++;
    retry = setTimeout(connect, remote ? Math.min(1000 * step, 5000) : Math.min(100 * step, 1000));
  };
  const connect = async () => {
    let url = local;
    try {
      url = (await streamUrl?.(lastClose)) ?? local;
    } catch {
      // The shell or site bridge keeps the reason for the workspace banner (`coreError`). Try again shortly.
      lastClose = undefined;
      if (!stopped) later(true);
      return;
    }
    lastClose = undefined;
    if (stopped) return;
    const remote = url !== local;
    const open = new WebSocket(url);
    socket = open;
    const pending = new Map<number, (reply: Reply) => void>();
    const listeners = new Set<(push: Push) => void>();
    let nextId = 0;

    function call<M extends keyof Methods>(method: M, params?: Methods[M]["params"]) {
      return new Promise<Methods[M]["result"]>((resolve, reject) => {
        const id = ++nextId;
        pending.set(id, (reply) =>
          reply.error
            ? reject(new Error(reply.error.message))
            : resolve(reply.result as Methods[M]["result"]),
        );
        open.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
      });
    }
    function on<N extends keyof Notifications>(method: N, listener: (params: Notifications[N]) => void) {
      const onPush = (push: Push) => push.method === method && listener(push.params as Notifications[N]);
      listeners.add(onPush);
      return () => listeners.delete(onPush);
    }
    open.onopen = () => {
      attempts = 0;
      onCore({ call, on });
    };

    // Replies carry the request id; pushes (notifications) don't.
    open.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if ("id" in message) {
        pending.get(message.id)?.(message);
        pending.delete(message.id);
      } else {
        for (const listener of listeners) listener(message);
      }
    };

    // Core not up yet or restarting (e.g. `tsx watch`), or the relay dropped: go offline and retry.
    open.onclose = (event) => {
      onCore(undefined);
      lastClose = { code: event.code, reason: event.reason };
      later(remote);
    };
  };
  void connect();
  return () => {
    stopped = true;
    clearTimeout(retry);
    if (socket) {
      socket.onclose = null;
      socket.close();
    }
  };
}

/** React's view of `connectCore`: the live core, or `undefined` while it is unreachable. */
export function useCore(): Core | undefined {
  const [core, setCore] = useState<Core>();
  useEffect(() => {
    // The public host has no core. Chat goes to the proxy, which holds the OpenRouter key.
    if (isPagesChat(window.location.hostname, Boolean(window.lilac), pageSiteBridge() !== undefined)) {
      setCore(createPagesCore());
      return;
    }
    return connectCore({
      local: resolveCoreUrl({
        shell: window.lilac?.coreUrl,
        search: window.location.search,
        saved: localStorage.getItem("lilac.core"),
      }),
      // The desktop shell, or on the hosted site the site bridge, mints the relay address.
      streamUrl: (lastClose) =>
        (window.lilac ?? pageSiteBridge())?.streamUrl?.(lastClose) ?? Promise.resolve(undefined),
      onCore: setCore,
    });
  }, []);
  return core;
}
