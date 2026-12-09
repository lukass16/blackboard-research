import { type ChildProcess, spawn } from "node:child_process";

export type SuperviseOptions = {
  command: string;
  args: string[];
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  /** Stops the loop and kills the running core. */
  signal: AbortSignal;
  log?: (line: string) => void;
  /** First wait before a restart; doubles up to `maxDelayMs` while the core keeps dying young. */
  restartDelayMs?: number;
  maxDelayMs?: number;
  /** A core that ran this long counts as healthy, so the next restart waits the short delay again. */
  healthyMs?: number;
  /** Each exit, with the end of what the core wrote to stderr. */
  onExit?: (code: number | null, stderr: string) => void;
};

/**
 * Keep one core running: start it, and when it exits on its own start it again. This is the whole of
 * `lilac worker` for now (a connector to the control plane comes later); it lets a machine hold a project
 * for days, through a crash or a bad moment, while an app attaches and detaches over a tunnel.
 */
export async function superviseCore(options: SuperviseOptions) {
  const { signal, log = () => {}, restartDelayMs = 1000, maxDelayMs = 30_000, healthyMs = 60_000 } = options;
  let delay = restartDelayMs;
  let child: ChildProcess | undefined;
  const stop = () => child?.kill();
  signal.addEventListener("abort", stop, { once: true });

  while (!signal.aborted) {
    const startedAt = Date.now();
    child = spawn(options.command, options.args, {
      cwd: options.cwd,
      env: options.env,
      stdio: ["inherit", "inherit", "pipe"],
    });
    let stderr = "";
    child.stderr?.on("data", (chunk: Buffer) => {
      process.stderr.write(chunk);
      stderr = (stderr + chunk).slice(-4000);
    });
    const code = await new Promise<number | null>((resolve) => {
      child?.once("error", () => resolve(null));
      child?.once("exit", (exitCode) => resolve(exitCode));
    });
    if (signal.aborted) break;
    options.onExit?.(code, stderr);
    delay = Date.now() - startedAt >= healthyMs ? restartDelayMs : Math.min(delay * 2, maxDelayMs);
    log(`core exited (${code}); restarting in ${Math.round(delay / 1000)} s`);
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, delay);
      signal.addEventListener(
        "abort",
        () => {
          clearTimeout(timer);
          resolve(undefined);
        },
        { once: true },
      );
    });
  }
}
