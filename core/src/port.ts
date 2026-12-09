import { CORE_PORT } from "./protocol.js";

/**
 * Where a core listens: `--port <n>` wins, then `LILAC_CORE_PORT`, then the default. The address stays
 * 127.0.0.1; a remote machine is reached through a tunnel or the worker, never a public socket.
 * Reads this process's own arguments unless given some. Returns the port and the arguments left over (the project folder).
 */
export function parseCorePort(
  argv: string[] = process.argv.slice(2),
  env: Record<string, string | undefined> = process.env,
) {
  const rest = [...argv];
  const at = rest.indexOf("--port");
  const raw = at < 0 ? env.LILAC_CORE_PORT : rest.splice(at, 2)[1];
  if (raw === undefined || raw === "") return { port: CORE_PORT, rest };
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`Invalid core port: ${raw}`);
  return { port, rest };
}
