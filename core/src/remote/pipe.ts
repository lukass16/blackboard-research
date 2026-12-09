import WebSocket from "ws";
import { closeReason } from "./wire.js";

/** Close codes a relay passes through as they are (wire contract §6); anything else becomes 1001. */
export const relayCode = (code: number) => (code === 1000 || (code >= 4000 && code < 5000) ? code : 1001);

/**
 * Join two WebSockets: every message goes across unchanged (text stays text, binary stays binary), and
 * when one side closes the other closes with the same code. `b` may still be on its way (a core that is
 * starting); messages from `a` wait for it. When `b` cannot be had, `a` closes with the error's `closeCode`
 * (default 4012) and its message.
 */
export function pipeSockets(a: WebSocket, b: WebSocket | Promise<WebSocket>) {
  const queues = new Map<WebSocket, Array<{ data: WebSocket.RawData; binary: boolean }>>();
  let other: WebSocket | undefined;

  const relay = (from: WebSocket, to: () => WebSocket | undefined) => {
    queues.set(from, []);
    from.on("message", (data, binary) => {
      const target = to();
      if (target?.readyState === WebSocket.OPEN) target.send(data, { binary });
      else queues.get(from)?.push({ data, binary });
    });
    from.on("close", (code, reason) => {
      const target = to();
      if (!target) return;
      if (target.readyState === WebSocket.OPEN)
        target.close(relayCode(code), reason.toString().slice(0, 120));
      else target.terminate();
    });
    // A socket error is followed by its close; listening here keeps it from crashing the process.
    from.on("error", () => {});
  };
  /** Send what `from` said while `to` was not open yet. */
  const flush = (from: WebSocket, to: WebSocket) => {
    for (const { data, binary } of queues.get(from)?.splice(0) ?? []) to.send(data, { binary });
  };
  const whenOpen = (socket: WebSocket, then: () => void) =>
    socket.readyState === WebSocket.OPEN ? then() : socket.once("open", then);

  relay(a, () => other);
  void Promise.resolve(b).then(
    (socket) => {
      other = socket;
      relay(socket, () => a);
      if (a.readyState === WebSocket.CLOSED || a.readyState === WebSocket.CLOSING) return socket.terminate();
      whenOpen(socket, () =>
        whenOpen(a, () => {
          flush(a, socket);
          flush(socket, a);
        }),
      );
    },
    (error: Error & { closeCode?: number }) => {
      const close = () => a.close(error.closeCode ?? 4012, closeReason(error.message));
      whenOpen(a, close);
    },
  );
}
