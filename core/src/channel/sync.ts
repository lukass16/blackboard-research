import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { redact } from "../models/redact.js";
import type { ChannelMessage, SyncPlacement, SyncStatus } from "../protocol.js";
import { ApiError, type ControlPlane } from "../remote/api.js";
import { isCloneUrl, type Machine, type SyncProject } from "../remote/wire.js";
import { isMessage } from "./log.js";

/**
 * Chat sync. Every machine keeps its own `channel.jsonl`; the platform holds a numbered copy of the lines and
 * passes them on. This loop pulls the lines after the last number it saw, imports them (no turn starts), and
 * sends the lines written here. The platform never reads the text. Modelled on graph sync: ask for what you
 * missed, send what is new, and a retry changes nothing because the server skips ids it has.
 */

/** The signed-in account's server and the client calls a task needs. */
type AccountOf<Call extends keyof ControlPlane> = { server: string; remote: Pick<ControlPlane, Call> };
export type SyncAccount = AccountOf<
  "pullLines" | "sendLines" | "syncProject" | "machines" | "patchSyncProject"
>;

/** Where agents run, as the platform last said. A cached copy, so a core that restarts offline still knows. */
export type Placement = {
  /** This computer's platform machine id, or null when the platform did not say. */
  machine: string | null;
  home: string | null;
  placements: Record<string, string>;
  rev: number;
};

/** `.lilac/sync.json`: which platform project this folder follows, and how far each direction has got. */
export type SyncState = {
  server: string;
  project: string;
  /** This machine's tag, the prefix of every id it mints. */
  machine: string;
  /** The platform's number of the last line pulled. */
  seq: number;
  /** How many lines of the log have been sent (or are from elsewhere). A position, so ids stay opaque. */
  sent: number;
  placement?: Placement;
  /**
   * Per agent, how many log lines were looked at for lines to run here. A line before it is never handed to a
   * turn again, so a restart runs nothing twice. An agent with no entry starts after its own last line.
   */
  ran?: Record<string, number>;
};

export const SYNC_FILE = path.join(".lilac", "sync.json");

/** The server takes 1 to 500 lines per send and holds an empty pull for at most 25 seconds. */
const SEND_BATCH = 100;
const PULL_WAIT_SECONDS = 25;
const RETRY_MS = [1000, 2000, 5000, 15_000, 30_000];
// A nudge sends at once; this only catches a line a nudge missed.
const SEND_IDLE_MS = 30_000;
// Lines that start a turn. A notice, a thread stub or a status is only shown.
const RUNNABLE = new Set<ChannelMessage["kind"]>(["say", "task", "report", "question"]);
// Placement changes rarely and is read by comparing `rev`, so a slow poll is enough.
const PLACEMENT_MS = 30_000;

export async function readSyncState(root: string): Promise<SyncState | undefined> {
  const text = await readFile(path.join(root, SYNC_FILE), "utf8").catch(() => "");
  return text ? JSON.parse(text) : undefined;
}

/** Written beside the file, then renamed, so a crash never leaves half a state. */
async function writeSyncState(root: string, state: SyncState) {
  const file = path.join(root, SYNC_FILE);
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.tmp`;
  await writeFile(temp, `${JSON.stringify(state, null, 2)}\n`);
  await rename(temp, file);
}

/**
 * Turn sync on for a folder: make the platform project and record it. The file is the switch, so a running
 * core notices it. Already on is a no-op. Needs a signed-in account.
 */
export async function turnSyncOn(root: string, { server, remote }: AccountOf<"createSyncProject">) {
  const known = await readSyncState(root);
  if (known) return known;
  const project = await remote.createSyncProject(path.basename(root));
  // The id is saved straight away: a retry after a crash would make a second platform project.
  return followSyncProject(root, server, project.id);
}

/** Make this folder another machine of an existing platform project, with a tag of its own. */
export async function followSyncProject(root: string, server: string, project: string) {
  const state: SyncState = { server, project, machine: randomBytes(3).toString("hex"), seq: 0, sent: 0 };
  await writeSyncState(root, state);
  return state;
}

/** Turn sync off for a folder. Its log stays; the platform keeps its copy until it is deleted. */
export const turnSyncOff = (root: string) => rm(path.join(root, SYNC_FILE), { force: true });

/** Delete the platform's copy ("Delete synced copy"), then turn sync off. A copy already gone is fine. */
export async function deleteSyncedCopy(root: string, { remote }: AccountOf<"deleteSyncProject">) {
  const state = await readSyncState(root);
  if (state)
    await remote.deleteSyncProject(state.project).catch((error) => {
      if (!(error instanceof ApiError && error.status === 404)) throw error;
    });
  await turnSyncOff(root);
}

/**
 * Add an environment to the synced project: its worker clones `gitUrl` and follows the same platform project.
 * A project needs a git remote first, since code travels by git. Says in words what each refusal means.
 */
export async function joinEnvironment(
  root: string,
  { remote }: AccountOf<"createProject">,
  environment: { id: string; name: string },
  gitUrl: string | undefined,
) {
  const state = await readSyncState(root);
  if (!state) throw new Error("Turn chat sync on first.");
  // Never send credentials embedded in an https remote to the platform.
  const cloneUrl = gitUrl?.replace(/^(https:\/\/)[^/@\s]*@/, "$1");
  if (!cloneUrl || !isCloneUrl(cloneUrl))
    throw new Error(
      "The other machine gets the code from git, so this project needs an https or ssh remote. Add one with `git remote add origin <url>` and push.",
    );
  try {
    await remote.createProject(environment.id, {
      name: path.basename(root),
      gitUrl: cloneUrl,
      projectId: state.project,
    });
  } catch (error) {
    if (error instanceof ApiError && error.code === "worker_too_old")
      throw new Error(
        `${environment.name} runs an older Lilac. Run \`lilac update\` there, then add it again.`,
      );
    if (error instanceof ApiError && error.code === "environment_offline")
      throw new Error(`${environment.name} is offline. Start \`lilac worker\` there.`);
    throw error;
  }
}

/** A line another machine minted: its id is `<tag>.<n>` with a tag that is not ours. Older numeric ids are ours. */
const isForeign = (id: string, machine: string) => id.includes(".") && !id.startsWith(`${machine}.`);

type Deps = {
  root: string;
  channel: {
    history(): ChannelMessage[];
    importLines(lines: readonly ChannelMessage[]): ChannelMessage[];
    roster(): readonly { name: string }[];
    runImported(lines: readonly ChannelMessage[]): void;
    setMachineTag(tag: string | undefined): void;
  };
  account: () => Promise<SyncAccount | undefined>;
  onError?: (error: unknown) => void;
  /** Called when the status may have changed. */
  onStatus?: (status: SyncStatus) => void;
  /** Called when where agents run changed. */
  onPlacement?: (placement: SyncPlacement | null) => void;
  pullWaitSeconds?: number;
  placementMs?: number;
  retryMs?: readonly number[];
};

/** Open the sync of one project folder. It runs while `.lilac/sync.json` exists: `reload` follows the file. */
export async function openChannelSync(deps: Deps) {
  const { root, channel, account, onError = () => {}, onStatus = () => {}, onPlacement = () => {} } = deps;
  const placementMs = deps.placementMs ?? PLACEMENT_MS;
  const pullWait = deps.pullWaitSeconds ?? PULL_WAIT_SECONDS;
  const retryMs = deps.retryMs ?? RETRY_MS;
  let state = await readSyncState(root);
  // Each direction fails and recovers on its own, so a send error is not hidden by a pull that works.
  const failing = { pull: false, send: false, place: false };
  // Bumped whenever the loops restart or stop, so a loop from an earlier round ends at its next step.
  let generation = 0;
  const wakers: { pull?: () => void; send?: () => void; place?: () => void } = {};
  // Names of the account's machines, for showing where an agent runs. Not saved: the next poll refills it.
  let machines: SyncPlacement["machines"] = [];
  // A nudge that lands while the send loop is busy still skips its next rest.
  let nudged = false;
  let saving = Promise.resolve();

  // Lines from other machines come in after `sent` too, but they are not ours to send.
  const unsent = () =>
    state
      ? channel
          .history()
          .slice(state.sent)
          .filter((line) => !isForeign(line.id, state?.machine ?? "")).length
      : 0;
  const status = (): SyncStatus => ({
    state: !state ? "off" : failing.pull || failing.send ? "offline" : unsent() > 0 ? "waiting" : "synced",
    unsent: unsent(),
  });
  /** Whether this machine runs `agent`: placed here, or unplaced with this machine as home. Unknown means yes. */
  const runsHere = (agent: string) => {
    const placement = state?.placement;
    if (!placement?.machine) return true;
    const where = placement.placements[agent] ?? placement.home;
    return !where || where === placement.machine;
  };
  /** Whether this machine is the project's home, where tasks live. True when sync is off or home is unknown. */
  const atHome = () => {
    const placement = state?.placement;
    return !placement?.machine || !placement.home || placement.home === placement.machine;
  };
  const placementView = (): SyncPlacement | null => {
    const placement = state?.placement;
    return placement
      ? { machine: placement.machine, home: placement.home, placements: placement.placements, machines }
      : null;
  };
  /** Record progress. The file is the switch: one that was removed meanwhile (sync turned off) is not brought back. */
  const save = (own: SyncState) => {
    const snapshot = { ...own };
    saving = saving
      .then(async () => {
        const file = path.join(root, SYNC_FILE);
        if (!(await stat(file).catch(() => undefined))) return;
        await writeSyncState(root, snapshot);
        // The delete can land between the stat and this write. A file brought back after turn-off is removed.
        if (!state) await turnSyncOff(root);
      })
      .catch(onError);
    return saving;
  };

  /** The signed-in client for this project, or an error the loop reports and retries. */
  async function remoteOf() {
    const signedIn = await account();
    if (!signedIn || !state) throw new Error("Not signed in");
    if (state.server !== signedIn.server)
      throw new Error(`This project syncs with ${state.server}, not ${signedIn.server}.`);
    return signedIn.remote;
  }

  /**
   * Hand the lines other machines wrote for agents that run here to the channel, once each: a person typed at
   * another machine, or an agent placed there answered. Waits until the platform has said where agents run.
   */
  async function runArrived() {
    const own = state;
    if (!own?.placement?.machine) return;
    const history = channel.history();
    own.ran ??= {};
    const ran = own.ran;
    const due = new Set<number>();
    for (const { name } of channel.roster()) {
      const from = ran[name] ?? history.findLastIndex((line) => line.from === name) + 1;
      ran[name] = history.length;
      if (!runsHere(name)) continue;
      for (let at = from; at < history.length; at++) {
        const line = history[at];
        if (
          line.to === name &&
          line.from !== name &&
          RUNNABLE.has(line.kind) &&
          isForeign(line.id, own.machine)
        )
          due.add(at);
      }
    }
    // Saved before the turns start: a crash loses a turn rather than running it twice.
    await save(own);
    // Oldest first, so an agent reads its lines in the order they were written.
    channel.runImported([...due].sort((a, b) => a - b).map((at) => history[at]));
  }

  /** Take the platform's word on where agents run, and tell the app when it differs from what was known. */
  async function applyPlacement(own: SyncState, project: SyncProject, list: Machine[]) {
    if (state !== own) return;
    const next: Placement = {
      machine: list.find((item) => item.current)?.id ?? own.placement?.machine ?? null,
      home: project.home,
      placements: project.placements,
      rev: project.rev,
    };
    const names = list.map((item) => ({
      id: item.id,
      name: item.name,
      environment: item.isEnvironment,
      online: item.online,
    }));
    const changed = JSON.stringify([own.placement, machines]) !== JSON.stringify([next, names]);
    own.placement = next;
    machines = names;
    if (!changed) return;
    await save(own);
    onPlacement(placementView());
  }

  /** Read where agents run. Names come with it: they are what the picker and the badges show. */
  async function refreshPlacement() {
    const remote = await remoteOf();
    const own = state;
    if (!own) return;
    const [project, list] = await Promise.all([remote.syncProject(own.project), remote.machines()]);
    await applyPlacement(own, project, list);
    await runArrived();
  }

  /** Place `agent` on a machine, or back home with null. The platform checks the machine is an environment. */
  async function place(agent: string, machine: string | null) {
    if (!state) throw new Error("Turn chat sync on to place an agent on another machine.");
    const remote = await remoteOf();
    const own = state;
    if (!own) return placementView();
    const project = await remote.patchSyncProject(own.project, { placements: { [agent]: machine } });
    await applyPlacement(own, project, await remote.machines());
    return placementView();
  }

  /** Import what other machines wrote. With `wait`, an empty answer is held until a line arrives. */
  async function pull(wait: number) {
    const remote = await remoteOf();
    const own = state;
    if (!own) return;
    // A page is up to 500 lines. Keep asking, without waiting, until the project's newest number is reached.
    for (let pulled = await remote.pullLines(own.project, own.seq, wait); ; ) {
      const lines = pulled.lines.flatMap((line) => {
        try {
          const parsed: unknown = JSON.parse(line.data);
          return isMessage(parsed) ? [parsed] : [];
        } catch {
          return []; // A line this Lilac cannot read is skipped, not retried forever.
        }
      });
      // Sync was turned off or moved while the request ran: those lines belong to a project no longer followed.
      if (state !== own) return;
      channel.importLines(lines);
      own.seq = pulled.lines.at(-1)?.seq ?? own.seq;
      await save(own);
      await runArrived();
      if (pulled.lines.length === 0 || own.seq >= pulled.seq) return;
      pulled = await remote.pullLines(own.project, own.seq, 0);
    }
  }

  /** Send the lines written here, in batches. The position moves after each batch, so a failure resends only the rest. */
  async function send() {
    const remote = await remoteOf();
    const own = state;
    if (!own) return;
    const history = channel.history();
    for (let at = own.sent; at < history.length && state === own; ) {
      const batch = history.slice(at, at + SEND_BATCH);
      const mine = batch.filter((line) => !isForeign(line.id, own.machine));
      // Keys never leave the machine, so each line is scrubbed the way the trace is.
      if (mine.length > 0)
        await remote.sendLines(own.project, {
          lines: mine.map((line) => ({ id: line.id, data: JSON.stringify(redact(line)) })),
        });
      at += batch.length;
      own.sent = at;
      await save(own);
    }
  }

  /** Sleep that `wake` (a nudge, or the end of the loop) cuts short. */
  const sleep = (which: "pull" | "send" | "place", ms: number) =>
    new Promise<void>((resolve) => {
      if (which === "send" && nudged) {
        nudged = false;
        return resolve();
      }
      // The waker is removed once used, so a late nudge cannot clear the flag of the next sleep.
      const wake = () => {
        clearTimeout(timer);
        wakers[which] = undefined;
        resolve();
      };
      const timer = setTimeout(wake, ms);
      wakers[which] = () => {
        if (which === "send") nudged = false;
        wake();
      };
    });

  /**
   * Repeat `step` until this generation ends. A failure backs off and tries again, so a laptop that sleeps
   * catches up. `idle` is how long a quiet round rests: the pull's own long poll needs none.
   */
  async function loop(
    which: "pull" | "send" | "place",
    mine: number,
    step: () => Promise<void>,
    idle: number,
  ) {
    for (let failures = 0; generation === mine; ) {
      try {
        await step();
        failing[which] = false;
        failures = 0;
        onStatus(status());
        if (idle > 0 && generation === mine) await sleep(which, idle);
      } catch (error) {
        if (generation !== mine) return;
        // The platform's copy is gone ("Delete synced copy"), so there is nothing left to follow.
        if (error instanceof ApiError && error.status === 404) {
          end(); // The other loop is likely failing the same way; one report is enough.
          onError(new Error("The synced copy was deleted, so chat sync is off."));
          // In line with the saves, so one that is already running cannot write the file back.
          saving = saving.then(() => turnSyncOff(root)).catch(onError);
          await saving;
          return reload();
        }
        failing[which] = true;
        onStatus(status());
        onError(error);
        await sleep(which, retryMs[Math.min(failures++, retryMs.length - 1)]);
      }
    }
  }

  let running: Promise<unknown> | undefined;
  /** Begin following `state`: new ids carry its tag, lines wait to go out, and others' lines come in. */
  function start() {
    end();
    channel.setMachineTag(state?.machine);
    const mine = generation;
    running = state
      ? Promise.all([
          loop("pull", mine, () => pull(pullWait), 0),
          loop("send", mine, send, SEND_IDLE_MS),
          loop("place", mine, refreshPlacement, placementMs),
        ])
      : undefined;
  }
  /** Stop the loops of the current generation. */
  function end() {
    generation += 1;
    wakers.pull?.();
    wakers.send?.();
    wakers.place?.();
  }

  /** Follow what `.lilac/sync.json` says now: a new project starts the loops, a removed file stops them. */
  async function reload() {
    const next = await readSyncState(root);
    if (next?.project === state?.project && next?.machine === state?.machine) return;
    state = next;
    failing.pull = failing.send = failing.place = false;
    start();
    onStatus(status());
    onPlacement(placementView());
  }
  if (state) start();

  return {
    reload,
    /** A new local line is waiting: send it now instead of at the next round. */
    nudge() {
      nudged = true;
      wakers.send?.();
    },
    /** Whether the chat is synced, which is when an agent rename is refused. */
    active: () => state !== undefined,
    status,
    runsHere,
    atHome,
    placement: placementView,
    place,
    /** Stop the loops and wait for the last write. For tests and shutdown. */
    async stop() {
      end();
      await running;
      await saving;
    },
  };
}
