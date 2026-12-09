import { takeValue } from "../channel/headless-args.js";
import { appConfigDir } from "../models/keys.js";
import { readAccount, readCredential, resolveServer, saveCredential, saveServer } from "./account.js";
import { ApiError, controlPlane, protocolProblem } from "./api.js";
import { serveRemoteCore } from "./bridge.js";
import { login } from "./login.js";
import { nodeFetch } from "./net.js";
import type { Environment } from "./wire.js";

/**
 * The account commands: `lilac login`, `logout`, `server`, `environments`, `connect`. Each prints plain
 * lines and never a token, a device code, or a stream ticket.
 */

/** Server, saved credential and an API client, for a command that may take `--server`. */
export async function remoteContext(args: string[], env: NodeJS.ProcessEnv = process.env) {
  const dir = appConfigDir(env);
  const server = resolveServer(await readAccount(dir), env, takeValue(args, "--server"));
  const credential = await readCredential(dir, server, env);
  const api = controlPlane({ server, token: credential?.token, fetch: nodeFetch });
  return { dir, server, credential, api };
}

/** The signed-in context, or an error that says how to sign in. */
export async function signedIn(args: string[], env: NodeJS.ProcessEnv = process.env) {
  const context = await remoteContext(args, env);
  if (!context.credential) throw new Error(`Not signed in to ${context.server}. Run \`lilac login\`.`);
  return context;
}

/** Find an environment by id, or by its name when exactly one has it. */
function findEnvironment(list: Environment[], wanted: string): Environment {
  const byId = list.find((environment) => environment.id === wanted);
  if (byId) return byId;
  const named = list.filter((environment) => environment.name.toLowerCase() === wanted.toLowerCase());
  if (named.length === 1) return named[0];
  throw new Error(
    named.length
      ? `${named.length} environments are called ${wanted}; use the id.`
      : `No environment ${wanted}.`,
  );
}

const gib = (bytes: number) => `${Math.round(bytes / 2 ** 30)} GB`;

export const REMOTE_USAGE =
  "lilac login [--server <url>] [--check] | lilac logout | lilac server [<url> | --reset] | lilac environments | lilac connect <environment> <project path> [--port <n>]";

/** Run one account command. Returns false when `group` is not one of them. */
export async function runRemoteCommand(group: string | undefined, args: string[]): Promise<boolean> {
  if (group === "login") {
    const check = args.includes("--check");
    const context = await remoteContext(args.filter((arg) => arg !== "--check"));
    if (check) {
      if (!context.credential) throw new Error(`Not signed in to ${context.server}.`);
      const me = await context.api.me();
      console.log(`Signed in to ${context.server} as machine ${me.machineId}.`);
      return true;
    }
    const problem = protocolProblem(await context.api.meta());
    if (problem) throw new Error(problem);
    const { machineId } = await login({
      dir: context.dir,
      server: context.server,
      api: context.api,
      client: "cli",
      show: (start) =>
        console.log(`Open ${start.verificationUrl} and enter ${start.userCode}\nWaiting for approval…`),
    });
    console.log(`Signed in. This machine is ${machineId}. Run \`lilac worker\` to make it an environment.`);
    return true;
  }
  if (group === "logout") {
    const context = await remoteContext(args);
    if (context.credential?.machineId) {
      // Revoke on the server first, so the token stops working even if a copy of the file survives.
      await context.api.revokeMachine(context.credential.machineId).catch((error: unknown) => {
        if (!(error instanceof ApiError && (error.status === 401 || error.status === 404))) throw error;
      });
    }
    await saveCredential(context.dir, context.server, undefined);
    console.log(`Signed out of ${context.server}.`);
    return true;
  }
  if (group === "server") {
    const dir = appConfigDir();
    const reset = args.includes("--reset");
    const raw = args.find((arg) => !arg.startsWith("--"));
    if (reset || raw) await saveServer(dir, reset ? undefined : raw);
    console.log(resolveServer(await readAccount(dir)));
    return true;
  }
  if (group === "environments") {
    const { api } = await signedIn(args);
    const list = await api.environments();
    if (list.length === 0) console.log("No environments yet. Run `lilac worker` on a machine to add one.");
    for (const environment of list) {
      const facts = environment.facts;
      const hardware = facts
        ? `${facts.cpus} CPUs, ${gib(facts.memoryBytes)}${facts.gpus.length ? `, ${facts.gpus.length} GPU` : ""}`
        : "";
      console.log(
        [
          environment.name,
          environment.kind,
          environment.online ? "online" : "offline",
          hardware,
          environment.id,
        ]
          .filter(Boolean)
          .join("  "),
      );
      for (const project of environment.projects)
        console.log(`    ${project.path}${project.open ? `  open, ${project.runningAgents} working` : ""}`);
    }
    return true;
  }
  if (group === "connect") {
    const port = Number(takeValue(args, "--port") ?? 0);
    const { api } = await signedIn(args);
    const [wanted, project] = args.filter((arg) => !arg.startsWith("--"));
    if (!wanted || !project)
      throw new Error("usage: lilac connect <environment> <project path> [--port <n>]");
    const environment = findEnvironment(await api.environments(), wanted);
    const bridge = await serveRemoteCore({ api, environment: environment.id, project, port });
    const local = bridge.url.split(":").at(-1);
    console.log(`${project} on ${environment.name} is at ${bridge.url}`);
    console.log(`  LILAC_CORE_URL=${bridge.url} lilac chat     or open the web UI with ?core=${local}`);
    await new Promise<void>((resolve) => {
      for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => resolve());
    });
    await bridge.close();
    return true;
  }
  return false;
}
