import { spawn } from "node:child_process";
import { mkdir, realpath, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SandboxManager } from "@anthropic-ai/sandbox-runtime";
import { appConfigDir } from "../models/keys.js";
import type { NetworkPolicy } from "./network.js";

/**
 * OS sandbox for everything an agent or a user script runs: macOS `sandbox-exec`, Linux `bubblewrap`.
 * Both give a process tree two limits. It can write only inside the project (and temp and cache folders).
 * Its network goes through a proxy in this process, which passes the allowlist and asks about the rest.
 * The agent process itself is not sandboxed: it must reach the model and the core.
 */

/**
 * Project paths that must never leave the machine, not even to the model provider. Empty for now:
 * everything may go. A future "never send" marker fills this list, and it is already unreadable
 * inside the sandbox. Reads by the agent's own file tools are the part that still needs a hook.
 */
export const NEVER_SEND: string[] = [];

// Credentials a script has no reason to read. The Lilac machine token (`lilac login`) opens a terminal on
// every connected environment, so an agent here must not be able to take it to another machine.
const SECRET_DIRS = [
  "~/.ssh",
  "~/.aws",
  "~/.gnupg",
  path.join(appConfigDir(), "account.json"),
  ...(process.env.LILAC_TOKEN_FILE ? [process.env.LILAC_TOKEN_FILE] : []),
];

export type WrappedCommand = { command: string; args: string[]; env: Record<string, string> };

export type Sandbox = {
  /** How to launch `argv` inside the sandbox. `survivesCore` lets a run outlive the core process. */
  wrap(argv: string[], options?: { survivesCore?: boolean }): Promise<WrappedCommand>;
  /** Env that points an agent's shell at the sandbox. */
  shellEnv: Record<string, string>;
  close(): Promise<void>;
};

/**
 * Open the sandbox, or carry on without it. On your own machine a host that cannot run it (a cluster
 * without user namespaces, a container) still gets a working core, and the app marks it "not sandboxed".
 * `required` keeps the old hard stop: Lilac cloud machines set `LILAC_REQUIRE_SANDBOX=1`.
 */
export async function openSandboxOrSkip(
  open: () => Promise<Sandbox>,
  required: boolean,
): Promise<{ sandbox?: Sandbox; unsandboxed?: string }> {
  try {
    return { sandbox: await open() };
  } catch (error) {
    if (required) throw error;
    return { unsandboxed: error instanceof Error ? error.message : String(error) };
  }
}

/** POSIX single-quote, so an argv survives being joined into one shell line. */
function shellQuote(argv: string[]) {
  return argv.map((arg) => `'${arg.replaceAll("'", `'\\''`)}'`).join(" ");
}

/**
 * Start the proxy and the sandbox. `ask` answers for a host the allowlist does not cover:
 * true lets the connection through. Throws with install steps when the OS lacks a dependency.
 */
export async function openSandbox({
  root,
  policy,
  ask,
  coreUrl,
}: {
  root: string;
  policy: NetworkPolicy;
  ask: (host: string, port?: number) => Promise<boolean>;
  coreUrl: string;
}): Promise<Sandbox> {
  const { errors } = SandboxManager.checkDependencies();
  if (!SandboxManager.isSupportedPlatform() || errors.length > 0) {
    throw new Error(
      `The sandbox needs ${errors.join(", ") || "macOS or Linux"}. On Linux: apt install bubblewrap socat. ` +
        'Or set mode = "off" under [network] in lilac.toml.',
    );
  }

  // The shell is wrapped where the agent runs it, in another process; see shell.ts.
  const shell = process.env.SHELL || "/bin/bash";
  const shim = path.join(root, ".lilac", "shell", path.basename(shell));
  await mkdir(path.dirname(shim), { recursive: true });
  // Same runtime and loader flags as this process, so it runs from source (tsx) and from dist.
  const shellScript = fileURLToPath(import.meta.resolve("./shell.js"));
  await writeFile(
    shim,
    `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec '${process.execPath}' ${process.execArgv.map((a) => `'${a}'`).join(" ")} '${shellScript}' "$@"\n`,
    { mode: 0o755 },
  );

  // A host asked about once is not asked about again until the core restarts.
  const answers = new Map<string, Promise<boolean>>();
  const askOnce = (host: string, port?: number) => {
    const key = `${host}:${port ?? ""}`;
    let answer = answers.get(key);
    if (!answer) {
      answer = ask(host, port);
      answers.set(key, answer);
      // A refusal is not remembered: the next attempt asks again.
      void answer.then((allowed) => allowed || answers.delete(key));
    }
    return answer;
  };

  // Real paths: macOS `sandbox-exec` matches `/private/tmp`, not the `/tmp` link to it.
  const tmp = await realpath(tmpdir());
  const slashTmp = await realpath("/tmp");
  await SandboxManager.initialize(
    {
      network: { allowedDomains: policy.allow, deniedDomains: [] },
      filesystem: {
        denyRead: [...SECRET_DIRS, ...NEVER_SEND],
        // The project, temp, and the caches `uv` and matplotlib write to. Nothing else.
        allowWrite: [root, tmp, slashTmp, path.join(homedir(), ".cache")],
        denyWrite: [],
      },
    },
    ({ host, port }) => askOnce(host, port),
  );

  const sandbox: Sandbox = {
    shellEnv: {
      SHELL: shim,
      // Claude Code picks its shell from here first.
      CLAUDE_CODE_SHELL: shim,
      LILAC_REAL_SHELL: shell,
      LILAC_CORE_URL: coreUrl,
    },
    async wrap(argv, { survivesCore = false } = {}) {
      const wrapped = await SandboxManager.wrapWithSandboxArgv(
        shellQuote(argv),
        "/bin/sh",
        undefined,
        undefined,
        root,
      );
      const [command, ...args] = wrapped.argv;
      // bubblewrap kills its child when the parent dies. A detached run must outlive the core, so drop that
      // flag; the run keeps going, only without network, since the proxy lives in the core.
      const script = survivesCore ? args.map((a) => a.replace(" --die-with-parent", "")) : args;
      // Only what the sandbox added: the caller already has the rest of the environment.
      const added = Object.entries(wrapped.env).filter(([key, value]) => value !== process.env[key]);
      return { command, args: script, env: Object.fromEntries(added) as Record<string, string> };
    },
    close: () => SandboxManager.reset(),
  };

  // Installed is not enough: some hosts forbid the namespaces bubblewrap needs. Fail now, not per command.
  const probe = await sandbox.wrap(["true"]);
  const started = await new Promise<number | null>((resolve) =>
    spawn(probe.command, probe.args, { env: { ...process.env, ...probe.env }, stdio: "ignore" })
      .on("error", () => resolve(null))
      .on("close", resolve),
  );
  if (started !== 0) {
    await sandbox.close();
    throw new Error(
      "The sandbox cannot start a process here. On Linux, unprivileged user namespaces may be disabled. " +
        'Or set mode = "off" under [network] in lilac.toml.',
    );
  }
  return sandbox;
}
