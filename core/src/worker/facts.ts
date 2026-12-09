import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import os from "node:os";
import { SandboxManager } from "@anthropic-ai/sandbox-runtime";
import type { WorkerFacts } from "../remote/wire.js";

/** What a worker tells the control plane about its machine in `hello` (wire contract §4). */

type Run = (command: string, args: string[]) => Promise<string>;

const run: Run = (command, args) =>
  new Promise((resolve, reject) =>
    execFile(command, args, { timeout: 5000 }, (error, stdout) => (error ? reject(error) : resolve(stdout))),
  );

/** The installer sets `LILAC_VERSION` (its git commit); a checkout falls back to the package version. */
function lilacVersion(env: NodeJS.ProcessEnv) {
  if (env.LILAC_VERSION) return env.LILAC_VERSION;
  const manifest = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
  return manifest.version ?? "dev";
}

/**
 * Can the OS sandbox run here? Its tools must be installed, and on Linux bubblewrap must be allowed to make
 * namespaces, which many clusters and containers forbid. A core starts either way (see `openSandboxOrSkip`).
 */
async function sandboxAvailable(exec: Run): Promise<boolean> {
  if (!SandboxManager.isSupportedPlatform() || SandboxManager.checkDependencies().errors.length > 0)
    return false;
  if (process.platform !== "linux") return true;
  return exec("bwrap", ["--ro-bind", "/", "/", "--dev", "/dev", "--unshare-net", "true"]).then(
    () => true,
    () => false,
  );
}

/** Read this machine's facts. A missing tool (no GPU, no Slurm) is a fact, not an error. */
export async function readFacts(env: NodeJS.ProcessEnv = process.env, exec: Run = run): Promise<WorkerFacts> {
  const [gpus, slurm, sandbox] = await Promise.all([
    exec("nvidia-smi", ["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"]).then(
      (out) =>
        out
          .split("\n")
          .filter((line) => line.trim())
          .map((line) => {
            const [name = "", mib] = line.split(",").map((part) => part.trim());
            return Number(mib) > 0 ? { name, memoryBytes: Number(mib) * 2 ** 20 } : { name };
          }),
      () => [],
    ),
    exec("sbatch", ["--version"]).then(
      () => true,
      () => false,
    ),
    sandboxAvailable(exec),
  ]);
  return {
    hostname: env.LILAC_MACHINE_NAME || os.hostname(),
    os: process.platform,
    arch: process.arch,
    cpus: os.availableParallelism(),
    memoryBytes: os.totalmem(),
    gpus,
    scheduler: slurm ? "slurm" : null,
    lilacVersion: lilacVersion(env),
    sandbox: sandbox ? "available" : "unavailable",
  };
}
