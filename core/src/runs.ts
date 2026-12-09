import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, openSync } from "node:fs";
import { mkdir, open, readdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { isInside } from "./project.js";
import type { Run } from "./protocol.js";
import type { Sandbox } from "./sandbox/sandbox.js";

/**
 * Background runs: long scripts that outlive the window, and even the core.
 *
 * A run is a detached process (its own process group) whose output goes straight to a log file.
 * Everything else lives in `.lilac/runs/<id>/`, so a restarted core rebuilds the list from disk:
 *
 *   run.json   what was started: command, cwd, host, pid, and whether the user stopped it
 *   output.log combined stdout and stderr
 *   exit       the exit code, written by the shell wrapper when the command ends
 *
 * The folder is gitignored. Heavy outputs belong in `.lilac/outputs/`, which is too.
 */

/** What `run.json` keeps. The rest of a `Run` (state, last line, end time) is derived from the files. */
type RunRecord = Pick<Run, "id" | "name" | "command" | "host" | "jobId" | "pid" | "startedAt"> & {
  cwd: string;
  stoppedAt?: number;
};

const POLL_MS = 1000;
// SIGTERM first so a script can flush; SIGKILL if it ignores it.
const GRACE_MS = 5000;
const LOG_TAIL_BYTES = 200_000;
// The log tab opens on the last lines; "show full log" asks for all of them.
const LOG_TAIL_LINES = 300;

/** `sandbox`, when given, confines every run: writes stay in the project, network follows the policy. */
export function openRuns(
  root: string,
  env: Record<string, string>,
  onChange: (runs: Run[]) => void,
  sandbox?: Sandbox,
) {
  const base = path.join(root, ".lilac", "runs");
  const folder = (id: string) => path.join(base, id);

  /** Rebuild one run's state from its files. */
  async function describe(id: string): Promise<Run | undefined> {
    const record = await readRecord(folder(id));
    if (!record) return undefined;
    const { cwd: _cwd, stoppedAt, ...run } = record;
    const logFile = path.join(folder(id), "output.log");
    const lastLine =
      renderTerminal(await tail(logFile, 4096))
        .split("\n")
        .findLast((line) => line.trim())
        ?.trim() ?? "";

    const exit = await readFile(path.join(folder(id), "exit"), "utf8").catch(() => undefined);
    if (exit !== undefined) {
      const exitCode = Number.parseInt(exit, 10);
      const endedAt = (await stat(path.join(folder(id), "exit"))).mtimeMs;
      return { ...run, state: exitCode === 0 ? "finished" : "failed", endedAt, exitCode, lastLine };
    }
    if (record.pid !== undefined && isAlive(record.pid)) return { ...run, state: "running", lastLine };
    // No exit code and no process: stopped by the user, or gone for another reason.
    const endedAt = stoppedAt ?? (await stat(logFile).catch(() => undefined))?.mtimeMs ?? record.startedAt;
    return { ...run, state: stoppedAt ? "stopped" : "lost", endedAt, lastLine };
  }

  async function list() {
    const ids = await readdir(base).catch(() => [] as string[]);
    const runs = await Promise.all(ids.map(describe));
    return runs.filter((run) => run !== undefined).sort((a, b) => b.startedAt - a.startedAt);
  }

  // The monitor is push-based: tell the UI whenever any run's row would look different.
  let seen = "";
  const poll = setInterval(async () => {
    const runs = await list();
    const next = JSON.stringify(runs);
    if (next === seen) return;
    seen = next;
    onChange(runs);
  }, POLL_MS);
  poll.unref();

  return {
    list,

    /** Start `command` through the shell, in the project's Python env, detached from the core. */
    async start({ command, name, cwd }: { command: string; name?: string; cwd?: string }) {
      if (!command.trim()) throw new Error("Need a command");
      // Runs may only work inside the project.
      const dir = await realpath(path.resolve(root, cwd ?? ".")).catch(() => {
        throw new Error(`No such folder: ${cwd}`);
      });
      if (!isInside(root, dir)) throw new Error(`Outside the project: ${cwd}`);

      const id = randomUUID().slice(0, 8);
      await mkdir(folder(id), { recursive: true });
      const log = openSync(path.join(folder(id), "output.log"), "a");
      // The subshell keeps `exit` inside the command from skipping the exit-code line.
      const argv = ["sh", "-c", '( eval "$0" ); echo $? > "$1"', command, path.join(folder(id), "exit")];
      const launch = sandbox ? await sandbox.wrap(argv, { survivesCore: true }) : undefined;
      const child = spawn(launch?.command ?? argv[0], launch?.args ?? argv.slice(1), {
        cwd: dir,
        // Unbuffered so the log is live; no bytecode so `__pycache__` stays out of the project.
        env: { ...process.env, ...env, ...launch?.env, PYTHONUNBUFFERED: "1", PYTHONDONTWRITEBYTECODE: "1" },
        stdio: ["ignore", log, log],
        detached: true,
      });
      child.unref();
      closeSync(log);

      const record: RunRecord = {
        id,
        name: name?.trim() || command.trim().slice(0, 40),
        command,
        host: "local",
        pid: child.pid,
        startedAt: Date.now(),
        cwd: path.relative(root, dir) || ".",
      };
      await writeFile(path.join(folder(id), "run.json"), JSON.stringify(record, null, 2));
      const run = (await describe(id)) as Run;
      onChange(await list());
      return run;
    },

    /** Kill the run's whole process group, and return once it is gone. */
    async stop(id: string) {
      const record = await readRecord(folder(id));
      if (!record) throw new Error(`No such run: ${id}`);
      if (record.host !== "local") throw new Error(`Cannot stop a ${record.host} run from here yet`);
      if (record.pid !== undefined && isAlive(record.pid)) {
        await writeFile(
          path.join(folder(id), "run.json"),
          JSON.stringify({ ...record, stoppedAt: Date.now() }, null, 2),
        );
        // A negative pid signals the group, which takes the script's own children with it.
        process.kill(-record.pid, "SIGTERM");
        if (!(await exited(record.pid, GRACE_MS))) {
          process.kill(-record.pid, "SIGKILL");
          await exited(record.pid, GRACE_MS);
        }
      }
      onChange(await list());
      return (await describe(id)) as Run;
    },

    /** The log as a terminal would show it. By default only the last lines; `full` reads the whole file. */
    async log(id: string, full = false) {
      const file = path.join(folder(id), "output.log");
      const size = (await stat(file).catch(() => undefined))?.size ?? 0;
      const raw = full ? await readFile(file, "utf8").catch(() => "") : await tail(file, LOG_TAIL_BYTES);
      const lines = renderTerminal(raw).split("\n");
      const shown = full ? lines : lines.slice(-LOG_TAIL_LINES);
      const cut = shown.length < lines.length || (!full && size > LOG_TAIL_BYTES);
      return { text: shown.join("\n"), truncated: cut };
    },

    close() {
      clearInterval(poll);
    },
  };
}

export type Runs = ReturnType<typeof openRuns>;

async function readRecord(dir: string): Promise<RunRecord | undefined> {
  const text = await readFile(path.join(dir, "run.json"), "utf8").catch(() => undefined);
  return text ? (JSON.parse(text) as RunRecord) : undefined;
}

/** Signal 0 sends nothing; it only asks whether the process exists. */
function isAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

async function exited(pid: number, timeoutMs: number) {
  for (let waited = 0; waited < timeoutMs; waited += 50) {
    if (!isAlive(pid)) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return !isAlive(pid);
}

/** The last `bytes` of a file, or "" if it does not exist yet. */
async function tail(file: string, bytes: number) {
  const handle = await open(file, "r").catch(() => undefined);
  if (!handle) return "";
  try {
    const { size } = await handle.stat();
    const length = Math.min(size, bytes);
    const buffer = Buffer.alloc(length);
    await handle.read(buffer, 0, length, size - length);
    return buffer.toString("utf8");
  } finally {
    await handle.close();
  }
}

// ANSI escape sequences: colors, cursor moves, erase-line.
// biome-ignore lint/suspicious/noControlCharactersInRegex: matching the escape byte is the point
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;

/**
 * Render raw output like a terminal does: strip ANSI codes, and let "\r" return to the line start,
 * so a progress bar that rewrites itself 1000 times shows only its latest state.
 */
export function renderTerminal(raw: string) {
  return raw
    .replace(ANSI, "")
    .split("\n")
    .map((line) => line.split("\r").findLast((segment) => segment !== "") ?? "")
    .join("\n");
}
