import { chmod, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { coreSpawnSpec } from "../channel/headless.js";
import { takeValue } from "../channel/headless-args.js";
import { protocolProblem } from "../remote/api.js";
import { remoteContext } from "../remote/commands.js";
import { openProjectCores } from "./cores.js";
import { readFacts } from "./facts.js";
import { openWorkerProjects } from "./projects.js";
import { runWorker } from "./worker.js";

export const WORKER_USAGE =
  "lilac worker [--project <dir>] [--projects-root <dir>] [--server <url>] [--token-file <path>]";

/**
 * `lilac worker`: make this machine an environment. It signs in with the machine's credential (from
 * `lilac login`, or `--token-file` on a container or cloud box), dials out to the control plane, and runs
 * one core per project the app opens. `--project` adds a folder to the projects it holds.
 */
export async function runWorkerCommand(args: string[], project: string | undefined) {
  const tokenFile = takeValue(args, "--token-file");
  if (tokenFile) process.env.LILAC_TOKEN_FILE = path.resolve(tokenFile);
  const root = path.resolve(takeValue(args, "--projects-root") ?? path.join(homedir(), "lilac-projects"));
  const { dir, server, credential, api } = await remoteContext(args);
  if (!credential) throw new Error(`Not signed in to ${server}. Run \`lilac login\` first.`);
  // A server that cannot be reached now is retried by the loop; one that rejects this version is final.
  const meta = await api.meta().catch(() => undefined);
  const problem = meta && protocolProblem(meta);
  if (problem) throw new Error(problem);

  const projects = openWorkerProjects(dir, root);
  if (project) await projects.add(project);
  // A synced project's core reads the platform with this machine's login. The file is private to this user.
  const syncTokenFile = process.env.LILAC_TOKEN_FILE ?? path.join(dir, "worker-token");
  if (!process.env.LILAC_TOKEN_FILE) {
    await writeFile(syncTokenFile, `${credential.token}\n`, { mode: 0o600 });
    await chmod(syncTokenFile, 0o600);
  }
  const log = (line: string) => console.error(`lilac worker: ${line}`);
  const control = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => control.abort());
  console.log(`lilac worker: ${(await projects.list()).length} projects, new ones go in ${root}`);
  const stopped = await runWorker({
    server,
    token: credential.token,
    projects,
    // Cores do not need the machine token, so it stays out of their environment.
    cores: openProjectCores({
      spawn: coreSpawnSpec(),
      env: { ...process.env, LILAC_TOKEN_FILE: undefined },
      log,
    }),
    facts: () => readFacts(),
    syncEnv: { LILAC_SERVER: server, LILAC_TOKEN_FILE: syncTokenFile },
    signal: control.signal,
    log,
  });
  if (stopped) throw new Error(stopped);
}
