import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { activityStatusText } from "../agents/activity.js";
import type {
  AgentActivity,
  ChannelAttachment,
  ChannelEvent,
  ChannelMessage,
  InboundAttachment,
  RosterMember,
} from "../protocol.js";
import { type CoreClient, connectCore, defaultCoreUrl } from "../rpc-client.js";
import { formatEvent } from "./format.js";
import type { CliPermissionFlag } from "./headless-args.js";
import { attachHeadlessPolicy } from "./headless-policy.js";

export type HeadlessSessionOptions = {
  permissions: CliPermissionFlag;
};

/**
 * Channel RPCs the headless CLI needs. Tests swap in a fake instead of a WebSocket.
 */
export type ChannelPort = {
  roster(): Promise<RosterMember[]>;
  history(): Promise<ChannelMessage[]>;
  send(text: string, attachments?: InboundAttachment[]): Promise<{ id: string; files: ChannelAttachment[] }>;
  settled(): Promise<void>;
  onEvent(listener: (event: ChannelEvent) => void): () => void;
  /** Working agents, from the same fold the channel line uses. Absent on a scripted test port. */
  now?: () => Promise<AgentActivity[]>;
  onActivity?: (listener: (activities: AgentActivity[]) => void) => () => void;
  /** Stop one agent's turn. `timeout` is what its saved transcript records as the exit. */
  interrupt?: (agent: string, reason: "timeout") => Promise<void>;
  close(): void;
};

export function channelPort(client: CoreClient): ChannelPort {
  return {
    roster: () => client.call("agents/roster"),
    history: () => client.call("channel/history"),
    send: (text, attachments) => client.call("channel/send", { text, attachments }),
    settled: async () => {
      await client.call("channel/settled");
    },
    onEvent: (listener) => client.on("channel/event", listener),
    now: () => client.call("agents/now"),
    onActivity: (listener) => client.on("agents/now", listener),
    interrupt: async (agent, reason) => {
      await client.call("agents/interrupt", { agent, reason });
    },
    close: () => client.close(),
  };
}

/** Print every message already on the channel, then live events. */
export async function streamChannel(
  port: ChannelPort,
  write: (line: string) => void,
  options?: { since?: Set<string> },
) {
  const roster = await port.roster();
  const seen = options?.since ?? new Set<string>();

  for (const message of await port.history()) {
    if (seen.has(message.id)) continue;
    seen.add(message.id);
    write(formatEvent({ kind: "message", message }, roster));
  }

  return port.onEvent((event) => {
    if (event.kind === "message") {
      if (seen.has(event.message.id)) return;
      seen.add(event.message.id);
    }
    write(formatEvent(event, roster));
  });
}

/** Interactive project channel in the terminal. */
type TextOut = { write: (chunk: string) => void };

export async function chatInteractive(port: ChannelPort, output: TextOut = process.stdout) {
  // A transcript line clears the status, then the status paints again on the next row.
  let status = "";
  const writeLine = (line: string) => {
    output.write(`\r\x1b[2K${line}\n`);
    if (status) output.write(status);
  };
  const stopStream = await streamChannel(port, writeLine);
  const stopStatus = attachActivityStatus(port, output, (text) => {
    status = text;
  });
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    for (;;) {
      const line = await prompt.question("you> ");
      const text = line.trim();
      if (!text) continue;
      if (text === "/exit" || text === "/quit") break;
      await port.send(text);
    }
  } finally {
    stopStatus();
    stopStream();
    prompt.close();
  }
}

/** Redraw the working line in place. Quiet when the list is empty. A local clock, not a poll. */
function attachActivityStatus(port: ChannelPort, output: TextOut, hold: (text: string) => void) {
  if (!port.onActivity) return () => {};
  let current: AgentActivity[] = [];
  let timer: ReturnType<typeof setInterval> | undefined;
  let disposed = false;
  const paint = () => {
    const text = activityStatusText(current, Date.now());
    const shown = text ? `\x1b[2m${text}\x1b[0m` : "";
    hold(shown);
    output.write(`\r\x1b[2K${shown}`);
  };
  const arm = () => {
    if (current.length === 0) {
      if (timer) clearInterval(timer);
      timer = undefined;
      return;
    }
    timer ??= setInterval(paint, 1000);
  };
  const stop = port.onActivity((activities) => {
    current = activities;
    paint();
    arm();
  });
  void port
    .now?.()
    .then((activities) => {
      if (disposed) return;
      current = activities;
      if (activities.length === 0) return;
      paint();
      arm();
    })
    .catch(() => {});
  return () => {
    disposed = true;
    stop();
    if (timer) clearInterval(timer);
    hold("");
    output.write("\r\x1b[2K");
  };
}

/** One user message, stream until the channel is idle, then exit. */
export async function chatRun(
  port: ChannelPort,
  task: string,
  output: TextOut = process.stdout,
  timeoutMs?: number,
  attachments?: InboundAttachment[],
) {
  const seen = new Set<string>();
  let unfinished: string | undefined;
  const stopStream = await streamChannel(port, (line) => output.write(`${line}\n`), { since: seen });
  // A hop cap or an adapter error means the task did not finish. Exit non-zero for that.
  const stopFail = port.onEvent((event) => {
    if (event.kind === "hop" && event.waiting) unfinished ??= "waiting for you";
    if (event.kind === "message" && event.message.kind === "notice") unfinished ??= event.message.text;
  });
  await port.send(task, attachments);
  const timeoutMessage = timeoutMs
    ? `Timed out after ${formatDuration(timeoutMs)} waiting for the channel`
    : "";
  try {
    await withTimeout(port.settled(), timeoutMs, timeoutMessage);
  } catch (error) {
    // Giving up stops what is still working, so no turn runs on unwatched and its transcript says `timeout`.
    if (error instanceof Error && error.message === timeoutMessage)
      for (const { agent } of (await port.now?.()) ?? []) await port.interrupt?.(agent, "timeout");
    throw error;
  } finally {
    stopFail();
    stopStream();
  }
  if (unfinished) throw new Error(unfinished);
}

function formatDuration(ms: number) {
  if (ms < 1000) return `${ms}ms`;
  return `${Math.round(ms / 1000)}s`;
}

/** Exported for tests: a hung timer would keep `lilac run` alive until the cap fires. */
export async function withTimeout<T>(promise: Promise<T>, timeoutMs: number | undefined, message: string) {
  if (!timeoutMs) return promise;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

const srcDir = path.dirname(fileURLToPath(import.meta.url));
// `channel/` is under `src/` or `dist/`. The package root is `core/`, where tsx and the entry live.
const packageRoot = path.join(srcDir, "..", "..");

/** How to start the core. Tests check that these files exist; `lilac run` spawns them. */
export function coreSpawnSpec() {
  const built = path.join(packageRoot, "dist", "main.js");
  const entry = path.join(packageRoot, "src", "main.ts");
  const tsx = path.join(packageRoot, "node_modules", ".bin", "tsx");
  if (existsSync(built)) return { command: process.execPath, args: [built], cwd: packageRoot };
  if (existsSync(tsx) && existsSync(entry)) return { command: tsx, args: [entry], cwd: packageRoot };
  throw new Error(
    "The core is not built and the local tsx binary is missing. Run `pnpm --filter @lilac/core build` from the repo root.",
  );
}

/** Refuse to drive a core that already has a different project open. */
export function assertSameCoreProject(running: string, wanted: string) {
  const open = path.resolve(running);
  const asked = path.resolve(wanted);
  if (open === asked) return;
  throw new Error(`A core is already running for ${open}. Stop it before using ${asked}.`);
}

/**
 * Attach to the core at `defaultCoreUrl()`, or start one for `project` and tear it down on close. With
 * `LILAC_CORE_URL` set the core is remote: attach to whatever project it serves and never start one.
 */
export async function openChannel(
  project: string,
  options?: HeadlessSessionOptions,
  output: TextOut = process.stdout,
): Promise<ChannelPort & { shutdown: () => Promise<void> }> {
  let child: ChildProcess | undefined;
  let client: CoreClient | undefined;

  const remote = process.env.LILAC_CORE_URL !== undefined;
  try {
    client = await connectCore();
    const health = await client.call("health");
    if (!remote) assertSameCoreProject(health.project, project);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("A core is already running")) {
      client?.close();
      throw error;
    }
    client?.close();
    if (remote) throw error;
    child = spawnCore(project);
    await waitForCore(child);
    client = await connectCore();
    await client.call("health");
  }

  const stopPolicy = options ? await attachHeadlessPolicy(client, options.permissions, output) : undefined;
  const port = channelPort(client);
  return {
    ...port,
    async shutdown() {
      stopPolicy?.();
      port.close();
      if (!child) return;
      await new Promise<void>((resolve) => {
        child?.once("exit", () => resolve());
        child?.kill();
      });
    },
  };
}

function spawnCore(project: string) {
  const spec = coreSpawnSpec();
  return spawn(spec.command, [...spec.args, project], {
    cwd: spec.cwd,
    env: process.env,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

async function waitForCore(child: ChildProcess) {
  const deadline = Date.now() + 120_000;
  let errors = "";
  child.stderr?.on("data", (chunk) => {
    errors = (errors + chunk).slice(-2000);
  });

  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(errors.trim() || `Core exited with code ${child.exitCode}`);
    try {
      const probe = await connectCore();
      await probe.call("health");
      probe.close();
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  throw new Error(errors.trim() || `Timed out waiting for core at ${defaultCoreUrl()}`);
}
