import WebSocket, { WebSocketServer } from "ws";
import { isLocalUiOrigin } from "../server.js";
import { ApiError, type ControlPlane } from "./api.js";
import { agentFor } from "./net.js";
import { pipeSockets } from "./pipe.js";
import { CLOSE } from "./wire.js";

/**
 * `lilac connect`: a loopback address for a project on another environment. Each local connection (the
 * browser UI, `lilac chat`) gets its own relay stream with a fresh one-time ticket, so a page that
 * reconnects simply connects again. The machine token stays in this process.
 */
export async function serveRemoteCore({
  api,
  environment,
  project,
  port = 0,
}: {
  api: ControlPlane;
  environment: string;
  project: string;
  port?: number;
}) {
  const server = new WebSocketServer({
    host: "127.0.0.1",
    port,
    verifyClient: ({ origin }: { origin: string }) => isLocalUiOrigin(origin),
  });
  server.on("connection", (local) => {
    const remote = api
      .openStream(environment, project)
      .then(({ url }) => new WebSocket(url, { agent: agentFor(url) }))
      .catch((error: Error) => {
        const offline = error instanceof ApiError && error.code === "environment_offline";
        throw Object.assign(error, { closeCode: offline ? CLOSE.environmentOffline : undefined });
      });
    pipeSockets(local, remote);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const address = server.address();
  return {
    url: `ws://127.0.0.1:${typeof address === "object" && address ? address.port : port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
