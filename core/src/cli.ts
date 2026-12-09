import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { chatInteractive, chatRun, coreSpawnSpec, openChannel } from "./channel/headless.js";
import { DEFAULT_RUN_TIMEOUT_SEC, parseChannelFlags } from "./channel/headless-args.js";
import { runSyncCommand, SYNC_USAGE } from "./channel/sync-command.js";
import { discardWorkerBranch, mergeWorkerBranch, pruneAgentWorktrees } from "./channel/worktrees.js";
import { GRAPH_USAGE, runGraphCommand } from "./graph/command.js";
import { fetchCatalog } from "./models/openrouter.js";
import { parseCorePort } from "./port.js";
import { REMOTE_USAGE, runRemoteCommand } from "./remote/commands.js";
import { openRepo } from "./research/git.js";
import { addSkill, type Review } from "./skills/add.js";
import { listLibrary } from "./skills/library.js";
import { checkSte, formatSteReport, parseSteArgs } from "./ste/check.js";
import { runWorkerCommand, WORKER_USAGE } from "./worker/command.js";
import { superviseCore } from "./worker/supervise.js";

/**
 * `lilac chat` is the project channel in the terminal.
 * `lilac run "task"` sends one message and exits when agents finish.
 * `lilac login` signs this machine in; `lilac worker` then makes it an environment the app can reach
 * through the relay (`--port` instead keeps one core on loopback, for an SSH tunnel).
 * `lilac environments` lists them; `lilac connect` gives a remote project a loopback address.
 * `lilac update` reinstalls from the installer.
 * `lilac worktrees` merges or discards a worker branch, or prunes stale checkouts.
 * `lilac skills` and `lilac models` manage skills and the model catalog.
 * `lilac sync` shares the project's chat with its other machines through your account.
 * `lilac graph` keeps a graph of what you read: Markdown rows in `graphs/<name>/`, no core process needed.
 * `lilac ste-check` scores text for a rough ASD-STE100 check.
 */
const argv = process.argv.slice(2);
const at = argv.indexOf("--project");
const project = path.resolve(at < 0 ? process.cwd() : (argv.splice(at, 2)[1] ?? ""));
const yes = argv.includes("--yes");
const filtered = argv.filter((arg) => arg !== "--yes");
const channelFlags = parseChannelFlags(filtered);
const [group, command, ...rest] = filtered;
const spec = rest[0];

/** One screen to review: license, then every file, with the ones that can run marked. */
function print(review: Review) {
  console.log(`${review.name}  ${review.source}\nlicense: ${review.license}\n`);
  for (const file of review.files)
    console.log(`  ${file.runnable ? "run" : "   "}  ${file.path}  (${file.bytes} B)`);
  console.log("\n`run` files execute with the agent's shell. Read them before you say yes.");
}

function runTimeoutMs() {
  const sec = channelFlags.timeoutSec ?? DEFAULT_RUN_TIMEOUT_SEC;
  return sec === 0 ? undefined : sec * 1000;
}

const WORKTREES_USAGE =
  "usage: lilac worktrees merge <name> [--project <dir>] | lilac worktrees discard <name> [--force] [--project <dir>] | lilac worktrees prune [--project <dir>]";

/** Merge or discard one worker branch, or drop agent checkouts already contained in HEAD. */
async function runWorktrees(command: string | undefined, rest: string[]) {
  const force = rest.includes("--force");
  const name = rest.find((arg) => !arg.startsWith("--"));
  const extra = rest.filter((arg) => arg !== "--force" && arg !== name);
  try {
    if (extra.length > 0) throw new Error(WORKTREES_USAGE);
    const repo = await openRepo(project);
    if (command === "prune") {
      if (name || force) throw new Error(WORKTREES_USAGE);
      const removed = await pruneAgentWorktrees(repo);
      console.log(removed.length ? `Pruned ${removed.join(", ")}.` : "No stale agent worktrees.");
      return;
    }
    if (!name) throw new Error(WORKTREES_USAGE);
    if (command === "merge") {
      if (force) throw new Error("merge does not take --force. discard --force drops unmerged work.");
      console.log(await mergeWorkerBranch(repo, name));
      return;
    }
    if (command === "discard") {
      console.log(await discardWorkerBranch(repo, name, force));
      return;
    }
    throw new Error(WORKTREES_USAGE);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = error instanceof Error && error.message.startsWith("usage:") ? 2 : 1;
  }
}

/** Score files, or stdin when no path is given. Exit 1 under the threshold, 2 on a bad flag. */
async function runSteCheck(args: string[]) {
  let parsed: ReturnType<typeof parseSteArgs>;
  try {
    parsed = parseSteArgs(args);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 2;
    return;
  }
  if (parsed.files.length === 0 && process.stdin.isTTY) {
    console.error("usage: lilac ste-check [--threshold 0-100] [file...]");
    process.exitCode = 2;
    return;
  }
  const inputs = parsed.files.length > 0 ? parsed.files : ["stdin"];
  let failed = false;
  for (const name of inputs) {
    const text = name === "stdin" ? await readStdin() : await readFile(name, "utf8").catch(() => undefined);
    if (text === undefined) {
      console.error(`Cannot read ${name}.`);
      failed = true;
      continue;
    }
    const report = checkSte(text, parsed.threshold);
    console.log(formatSteReport(name, report));
    if (!report.pass) failed = true;
  }
  if (failed) process.exitCode = 1;
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}

async function runChannel(mode: "chat" | "run", task?: string) {
  let session: Awaited<ReturnType<typeof openChannel>> | undefined;
  try {
    session = await openChannel(project, { permissions: channelFlags.permissions });
    if (mode === "chat") await chatInteractive(session);
    else if (!task) {
      throw new Error(
        'usage: lilac run "<task>" [--project <dir>] [--attach <file>] [--permissions allow|deny|ask|plan|agent] [--timeout <seconds>]',
      );
    } else {
      const attachments = channelFlags.attach.map((file) => ({
        kind: "path" as const,
        path: path.resolve(file),
      }));
      await chatRun(
        session,
        task,
        process.stdout,
        runTimeoutMs(),
        attachments.length ? attachments : undefined,
      );
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  } finally {
    await session?.shutdown();
  }
}

/** Print an error the way the other commands do, and fail the process. */
function fail(error: unknown) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}

if (group === "worker" && !filtered.includes("--port")) {
  await runWorkerCommand(filtered.slice(1), at < 0 ? undefined : project).catch(fail);
} else if (["login", "logout", "server", "environments", "connect"].includes(group ?? "")) {
  await runRemoteCommand(group, filtered.slice(1)).catch(fail);
} else if (group === "update") {
  // The installer leaves a copy of itself in LILAC_HOME; running it again pulls and rebuilds.
  const home = process.env.LILAC_HOME;
  if (!home)
    fail(
      new Error(
        "This Lilac runs from a checkout. Update it with git pull, then pnpm install and pnpm build.",
      ),
    );
  else spawnSync("sh", [path.join(home, "install.sh")], { stdio: "inherit" });
} else if (group === "worker") {
  const { port } = parseCorePort(filtered.slice(1));
  const spec = coreSpawnSpec();
  const control = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => control.abort());
  console.log(
    `lilac worker: serving ${project} on ws://127.0.0.1:${port} (local only; reach it through a tunnel)`,
  );
  await superviseCore({
    command: spec.command,
    args: [...spec.args, "--port", String(port), project],
    cwd: spec.cwd,
    env: process.env,
    signal: control.signal,
    log: (line) => console.error(`lilac worker: ${line}`),
  });
} else if (group === "chat") {
  await runChannel("chat");
} else if (group === "run") {
  const task = filtered.slice(1).join(" ").trim();
  await runChannel("run", task);
} else if (group === "skills" && command === "add" && spec) {
  const added = await addSkill(project, spec, async (review) => {
    print(review);
    if (yes) return true;
    if (!process.stdin.isTTY) throw new Error("Not a terminal. Pass --yes to add without a prompt.");
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    const answer = await prompt.question("\nAdd this skill? [y/N] ");
    prompt.close();
    return /^y/i.test(answer);
  });
  console.log(added ? `Added ${added.name}. Commit .lilac/skills and .lilac/skills.lock.` : "Not added.");
} else if (group === "skills" && command === "list") {
  for (const skill of await listLibrary(project)) {
    console.log(
      `${skill.scope}  ${skill.name}  ${skill.source}${skill.error ? `  INVALID: ${skill.error}` : ""}`,
    );
  }
} else if (group === "graph") {
  const { code, output } = await runGraphCommand(filtered.slice(1), project);
  if (output) (code === 0 ? console.log : console.error)(output);
  process.exitCode = code;
} else if (group === "sync") {
  await runSyncCommand(command, project)
    .then((output) => console.log(output))
    .catch((error) => {
      fail(error);
      if (error instanceof Error && error.message.startsWith("usage:")) process.exitCode = 2;
    });
} else if (group === "worktrees") {
  await runWorktrees(command, rest);
} else if (group === "ste-check") {
  await runSteCheck([command, ...rest].filter((arg): arg is string => arg !== undefined));
} else if (group === "models") {
  for (const model of await fetchCatalog()) {
    const price = (usd: number) => `$${usd.toFixed(2)}`.padStart(7);
    const context = `${Math.round(model.contextLength / 1000)}k`.padStart(6);
    console.log(
      `${model.id.padEnd(28)}${context} ctx  ${price(model.inputUsdPerM)} in  ${price(model.outputUsdPerM)} out  per 1M tokens`,
    );
  }
} else {
  console.error(
    `usage: ${WORKER_USAGE} | lilac worker --port <n> [--project <dir>] | ${REMOTE_USAGE} | lilac update | ` +
      'lilac chat [--project <dir>] [--permissions allow|deny|ask|plan|agent] | lilac run "<task>" [--project <dir>] [--attach <file>] [--permissions allow|deny|ask|plan|agent] [--timeout <seconds>] | lilac worktrees merge <name> [--project <dir>] | lilac worktrees discard <name> [--force] [--project <dir>] | lilac worktrees prune [--project <dir>] | lilac skills add <owner>/<repo>/<path>@<commit> [--yes] | lilac skills list [--project <dir>] | lilac ste-check [--threshold 0-100] [file...] | lilac models | ' +
      `${SYNC_USAGE} | ` +
      GRAPH_USAGE,
  );
  process.exit(2);
}
