import { spawn } from "node:child_process";
import WebSocket from "ws";

/**
 * Stands in for the user's shell inside an agent. Agents run every command as `$SHELL -c ...`,
 * so pointing `SHELL` here sandboxes them without changing the agent. The core builds the
 * sandboxed command line (it owns the proxy); this process runs it and passes the exit code on.
 * It runs outside the sandbox: the agent starts it, and the sandboxed command has no way to reach the core.
 */

const real = process.env.LILAC_REAL_SHELL ?? "/bin/sh";
const argv = [real, ...process.argv.slice(2)];

/** Ask the core how to launch `argv` confined. With no answer nothing runs. */
function wrap(): Promise<{ command: string; args: string[]; env: Record<string, string> }> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(process.env.LILAC_CORE_URL ?? "");
    socket.once("error", reject);
    socket.once("open", () =>
      socket.send(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "sandbox/wrap", params: { argv } })),
    );
    socket.once("message", (data) => {
      socket.close();
      const reply = JSON.parse(data.toString());
      if (reply.error) reject(new Error(reply.error.message));
      else resolve(reply.result);
    });
  });
}

try {
  const { command, args, env } = await wrap();
  // The sandboxed command does not need the way back to the core.
  const { LILAC_CORE_URL: _url, LILAC_REAL_SHELL: _shell, ...rest } = process.env;
  const child = spawn(command, args, { stdio: "inherit", env: { ...rest, ...env } });
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => child.kill(signal));
  child.on("exit", (code, signal) => process.exit(code ?? (signal ? 128 : 1)));
} catch (error) {
  process.stderr.write(`lilac sandbox: ${error instanceof Error ? error.message : error}\n`);
  process.exit(126);
}
