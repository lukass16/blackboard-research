import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";

/**
 * A stand-in core for worker tests: `--port <n> <project>`, answers `health` and `agents/now`, echoes
 * anything else, and pushes one notification per connection. No real project or agent is involved. A
 * project named `broken` fails at startup the way a real core does; one named `slow` takes 1.5 s to listen.
 */
const here = fileURLToPath(import.meta.url);

/** How a test starts it: the same shape as `coreSpawnSpec()`. */
export const fakeCoreSpawn = {
  command: path.join(path.dirname(here), "..", "..", "node_modules", ".bin", "tsx"),
  args: [here],
};

if (process.argv[1] === here) {
  const argv = process.argv.slice(2);
  const port = Number(argv[argv.indexOf("--port") + 1]);
  const project = argv.at(-1);
  if (project && path.basename(project) === "broken")
    throw new Error("uv is not installed, so lilac cannot start");
  if (project && path.basename(project) === "slow") await new Promise((resolve) => setTimeout(resolve, 1500));
  const server = new WebSocketServer({ host: "127.0.0.1", port });
  server.on("connection", (socket) => {
    socket.send(JSON.stringify({ jsonrpc: "2.0", method: "hello", params: { project } }));
    socket.on("message", (data) => {
      const request = JSON.parse(data.toString());
      const result =
        request.method === "health"
          ? { pid: process.pid, project, protocol: 1, tokenFile: process.env.LILAC_TOKEN_FILE }
          : request.method === "agents/now"
            ? []
            : { echo: request.params };
      socket.send(JSON.stringify({ jsonrpc: "2.0", id: request.id, result }));
    });
  });
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => process.exit());
}
