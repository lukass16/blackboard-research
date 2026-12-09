import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import type { IPty } from "@lydell/node-pty";

/**
 * The Terminal tab's shells: the user's own login shell in the project folder, on a pty.
 *
 * Unlike agents and background runs, these are NOT inside the OS sandbox. This is the user typing at their
 * own machine, with their own permissions. The tab reaches the core over the same local-only socket as
 * every other method (see `server.ts`).
 *
 * The shell outlives the tab view (switching tabs unmounts it), so the core keeps a scrollback to replay
 * when the view comes back. It dies with its tab, or with the core.
 */

// Enough to repaint a screen of recent output; older lines are dropped.
const SCROLLBACK_CHARS = 100_000;
// SIGHUP first so the shell can hang up its jobs; SIGKILL if something ignores it.
const GRACE_MS = 3000;

type Session = { pty: IPty; scrollback: string };

/** A login line in flight. `mark` is stripped from the pty output. Nothing else in that output is parsed. */
type Pending = { mark: string; carry: string; onDone: () => void; started: number };

/**
 * Drop `mark` from a pty stream. A mark split across chunks stays in `carry` until it completes
 * or can no longer be the mark. Only a suffix that matches the mark's start is held back.
 */
export function stripCommandMark(
  carry: string,
  chunk: string,
  mark: string,
): { visible: string; carry: string; done: boolean } {
  const text = carry + chunk;
  const at = text.indexOf(mark);
  if (at >= 0) {
    return { visible: text.slice(0, at) + text.slice(at + mark.length), carry: "", done: true };
  }
  let hold = 0;
  const limit = Math.min(mark.length - 1, text.length);
  for (let size = 1; size <= limit; size++) {
    if (mark.startsWith(text.slice(-size))) hold = size;
  }
  return {
    visible: text.slice(0, text.length - hold),
    carry: hold === 0 ? "" : text.slice(-hold),
    done: false,
  };
}

// The pty is a native addon. It loads on the first terminal, not at startup, so a machine where it will not
// load (a missing or unsigned binary) loses the Terminal tab only, never the core.
let ptyModule: Promise<typeof import("@lydell/node-pty")> | undefined;
const loadPty = () => {
  ptyModule ??= import("@lydell/node-pty").catch((error) => {
    ptyModule = undefined;
    throw new Error(`The terminal is unavailable: ${error instanceof Error ? error.message : error}`);
  });
  return ptyModule;
};

/** Colorful defaults for tools in the Terminal tab; layered over the core env without touching dotfiles. */
export function terminalShellEnv(base: Record<string, string>): Record<string, string> {
  const entries: Array<[string, string]> = [
    ["TERM", "xterm-256color"],
    ["COLORTERM", "truecolor"],
    ["CLICOLOR", "1"],
    ["FORCE_COLOR", "1"],
    ["GIT_CONFIG_COUNT", "4"],
    ["GIT_CONFIG_KEY_0", "color.ui"],
    ["GIT_CONFIG_VALUE_0", "auto"],
    ["GIT_CONFIG_KEY_1", "color.diff"],
    ["GIT_CONFIG_VALUE_1", "auto"],
    ["GIT_CONFIG_KEY_2", "color.status"],
    ["GIT_CONFIG_VALUE_2", "auto"],
    ["GIT_CONFIG_KEY_3", "color.branch"],
    ["GIT_CONFIG_VALUE_3", "auto"],
    ["GREP_COLORS", "mt=01;33:sl=01;33:cx=01;32:fn=01;35:ln=01;36:bn=01;36:se=01;33:rs=0"],
    ["LS_COLORS", "di=1;34:ln=1;36:so=1;35:pi=1;33:ex=1;32:bd=1;33:cd=1;33:su=1;31:sg=1;31:tw=1;34:ow=1;33"],
    ["LSCOLORS", "Gxfxcxdxbxegedabagacad"],
  ];
  return { ...base, ...Object.fromEntries(entries) };
}

/** `env` is layered over the core's environment (the project's Python, say); `SHELL` picks the shell. */
export function openTerminals(
  root: string,
  env: Record<string, string>,
  onOutput: (id: string, data: string) => void,
  onExit: (id: string, code: number) => void,
) {
  const sessions = new Map<string, Session>();
  const pending = new Map<string, Pending>();

  // Take the completion mark out before scrollback and the UI. `onDone` runs after that output is visible.
  const applyMark = (id: string, data: string) => {
    const job = pending.get(id);
    if (!job) return data;
    const next = stripCommandMark(job.carry, data, job.mark);
    if (next.done) {
      pending.delete(id);
      queueMicrotask(job.onDone);
    } else job.carry = next.carry;
    return next.visible;
  };

  return {
    /** Attach to live session `id` and replay what it printed, or else start a shell in the project root. */
    async open({ cols, rows, id }: { cols: number; rows: number; id?: string }) {
      const live = id ? sessions.get(id) : undefined;
      if (id && live) {
        live.pty.resize(cols, rows);
        return { id, replay: live.scrollback };
      }

      const pty = await loadPty();
      // Read now, not at construction: `env` may gain the project Python while the core starts.
      const shellEnv = terminalShellEnv({ ...process.env, ...env } as Record<string, string>);
      const newId = randomUUID().slice(0, 8);
      const session: Session = {
        // `-l` so a shell started from the desktop app (no terminal PATH) still gets the user's profile.
        pty: pty.spawn(shellEnv.SHELL || "/bin/sh", ["-l"], {
          name: "xterm-256color",
          cwd: root,
          cols,
          rows,
          env: shellEnv,
        }),
        scrollback: "",
      };
      sessions.set(newId, session);
      session.pty.onData((data) => {
        const visible = applyMark(newId, data);
        if (visible.length === 0) return;
        session.scrollback = (session.scrollback + visible).slice(-SCROLLBACK_CHARS);
        onOutput(newId, visible);
      });
      session.pty.onExit(({ exitCode }) => {
        sessions.delete(newId);
        pending.delete(newId);
        onExit(newId, exitCode);
      });
      return { id: newId, replay: "" };
    },

    /**
     * Type `line` into the current shell (or a new one). `mark` is the private byte string that
     * line prints when it finishes. A login already running in that shell is left alone.
     */
    async run(line: string, mark: string, onDone: () => void) {
      const id = [...sessions.keys()].at(-1);
      const current = id ? pending.get(id) : undefined;
      const shell = id ? sessions.get(id) : undefined;
      if (id && current && shell) {
        const recent = Date.now() - current.started < 1000;
        const running = (await directChildren(shell.pty.pid)).length > 0;
        if (recent || running) return { id };
      }
      const sessionId = id ?? (await this.open({ cols: 80, rows: 24 })).id;
      pending.set(sessionId, { mark, carry: "", onDone, started: Date.now() });
      this.write(sessionId, line.endsWith("\n") ? line : `${line}\n`);
      return { id: sessionId };
    },

    write(id: string, data: string) {
      find(id).pty.write(data);
    },

    resize(id: string, cols: number, rows: number) {
      find(id).pty.resize(cols, rows);
    },

    /** Hang up the shell's process group and return once it is gone. */
    async close(id: string) {
      const session = sessions.get(id);
      if (!session) return;
      const { pid } = session.pty;
      const gone = new Promise<void>((resolve) => session.pty.onExit(() => resolve()));
      signalGroup(pid, "SIGHUP");
      const timer = setTimeout(() => signalGroup(pid, "SIGKILL"), GRACE_MS);
      await gone;
      clearTimeout(timer);
    },

    /** Synchronous, for the core's own exit: no time to be polite. */
    closeAll() {
      for (const { pty: shell } of sessions.values()) signalGroup(shell.pid, "SIGKILL");
    },
  };

  function find(id: string) {
    const session = sessions.get(id);
    if (!session) throw new Error(`No such terminal: ${id}`);
    return session;
  }
}

export type Terminals = ReturnType<typeof openTerminals>;

/** Direct children of the shell. Empty when `pgrep` is missing or the login command has exited. */
function directChildren(pid: number): Promise<number[]> {
  return new Promise((resolve) => {
    execFile("pgrep", ["-P", String(pid)], { timeout: 1000 }, (error, stdout) => {
      if (error && !stdout) {
        resolve([]);
        return;
      }
      resolve(
        String(stdout)
          .split("\n")
          .map((line) => Number(line))
          .filter((child) => child > 0),
      );
    });
  });
}

/** The pty makes the shell a session leader, so a negative pid reaches it and its children. */
function signalGroup(pid: number, signal: NodeJS.Signals) {
  try {
    process.kill(-pid, signal);
  } catch {
    // Already gone.
  }
}
