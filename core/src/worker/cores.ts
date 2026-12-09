import { createServer } from "node:net";
import path from "node:path";
import { coreUrlFor } from "../protocol.js";
import { connectCore } from "../rpc-client.js";
import { superviseCore } from "./supervise.js";

/**
 * The worker's cores: one per open project, each on its own private loopback port and kept alive by
 * `superviseCore`. The relay never reaches these ports; the worker pipes messages to them (see `worker.ts`).
 */
export type ProjectCores = {
  /**
   * Start the core for `project` (or reuse it) and resolve with its address once it answers. `env` is added
   * to the core's environment when it starts: a synced project's core gets the credential it syncs with.
   */
  open(project: string, env?: NodeJS.ProcessEnv): Promise<string>;
  close(project: string): Promise<void>;
  /** Open projects and their addresses. */
  list(): Array<{ project: string; url: string }>;
  closeAll(): Promise<void>;
};

type Spawn = { command: string; args: string[]; cwd?: string };

/** A port nothing listens on right now. The core binds it a moment later; a lost race just restarts it. */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => resolve(typeof address === "object" && address ? address.port : 0));
    });
  });
}

/** The line that says why a core died: its thrown `Error: ...` line, else the last thing it printed. */
export function exitReason(code: number | null, stderr: string): string {
  const lines = stderr
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const thrown = lines.find((line) => /^\w*Error: /.test(line));
  return thrown?.replace(/^\w*Error: /, "") ?? lines.at(-1) ?? `it exited with code ${code}`;
}

/**
 * Ask `url` for `health` until it answers, up to `timeoutMs`, or until the core exits. Checks the core
 * serves `project`.
 */
async function waitForCore(
  url: string,
  project: string,
  timeoutMs: number,
  exited: () => string | undefined,
) {
  const deadline = Date.now() + timeoutMs;
  let last: unknown;
  while (Date.now() < deadline) {
    const reason = exited();
    if (reason) throw new Error(reason);
    try {
      const client = await connectCore(url);
      const health = await client.call("health");
      client.close();
      if (path.resolve(health.project) !== path.resolve(project))
        throw new Error(`Port taken by a core for ${health.project}`);
      return;
    } catch (error) {
      last = error;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  throw new Error(`The core for ${project} did not start: ${last instanceof Error ? last.message : last}`);
}

export function openProjectCores({
  spawn,
  env = process.env,
  log = () => {},
  startTimeoutMs = 60_000,
}: {
  spawn: Spawn;
  env?: NodeJS.ProcessEnv;
  log?: (line: string) => void;
  startTimeoutMs?: number;
}): ProjectCores {
  const running = new Map<
    string,
    { url: string; stop: AbortController; done: Promise<void>; ready: Promise<string> }
  >();

  async function close(project: string) {
    const entry = running.get(path.resolve(project));
    if (!entry) return;
    running.delete(path.resolve(project));
    entry.stop.abort();
    await entry.done;
  }

  return {
    open(project, extraEnv) {
      const key = path.resolve(project);
      const existing = running.get(key);
      if (existing) return existing.ready;
      const stop = new AbortController();
      const entry = { url: "", stop, done: Promise.resolve(), ready: Promise.resolve("") };
      entry.ready = freePort().then(async (port) => {
        entry.url = coreUrlFor(port);
        let exited: string | undefined;
        entry.done = superviseCore({
          ...spawn,
          args: [...spawn.args, "--port", String(port), key],
          env: { ...env, ...extraEnv },
          signal: stop.signal,
          log: (line) => log(`${path.basename(key)}: ${line}`),
          onExit: (code, stderr) => {
            exited = exitReason(code, stderr);
          },
        });
        await waitForCore(entry.url, key, startTimeoutMs, () => exited);
        return entry.url;
      });
      running.set(key, entry);
      // A core that never answers is taken down, so the next open starts fresh.
      entry.ready.catch(() => close(key));
      return entry.ready;
    },
    close,
    list: () => [...running].filter(([, entry]) => entry.url).map(([project, { url }]) => ({ project, url })),
    closeAll: async () => {
      await Promise.all([...running.keys()].map(close));
    },
  };
}
