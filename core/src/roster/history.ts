import path from "node:path";
import type { Project } from "../project.js";
import type { RosterSnapshot, RosterState } from "../protocol.js";
import type { RosterRef } from "../remote/wire.js";
import { appSkillsDir } from "../skills/library.js";
import { describeGraphs, type GraphReport } from "./graphs.js";
import { applySnapshot, checkSnapshot, readSnapshot, snapshotHash } from "./snapshot.js";
import { type ProjectRoster, readProjectRoster, recordChange, writeProjectRoster } from "./state.js";

/** The part of an apply that touches a running channel. Without it, only the files change. */
export type LiveRoster = {
  /** Throws when the running project cannot take the team now. Runs before anything is written. */
  check(snapshot: RosterSnapshot): Promise<void>;
  /** Swaps the running channel to the new team. Runs after the files say it. */
  swap(snapshot: RosterSnapshot): Promise<void>;
};

type Options = {
  appDir?: string;
  now?: () => number;
  /** Clones the graphs a team names that this machine lacks. Runs once the team is applied. */
  graphs?: (snapshot: RosterSnapshot) => Promise<GraphReport>;
  /** How long file events must go quiet before the team is read again. */
  delayMs?: number;
  onChange?: (state: RosterState) => void;
};

const CHANGE_DELAY_MS = 300;
const profilesFolder = path.join(".lilac", "profiles");

/**
 * The wire form of a project's roster file: notes and colors, not profile texts. `edited` is true when the
 * team now differs from the copy it came from. `latest` is the account roster's newest version, when known.
 */
export function rosterState(state: ProjectRoster, latest?: number): RosterState {
  const newest = state.history.at(-1);
  return {
    ...(state.from ? { from: { name: state.from.name, version: state.from.version } } : {}),
    edited: Boolean(state.from && newest && snapshotHash(newest.snapshot) !== state.from.sha),
    ...(latest === undefined ? {} : { latest }),
    history: state.history.map(({ at, note, snapshot }) => ({
      at,
      note,
      agents: snapshot.agents.map(({ member }) => ({
        name: member.name,
        color: member.color,
        coordinator: member.coordinator,
      })),
    })),
  };
}

/**
 * Keeps `.lilac/roster.json` in step with the team. The watcher is the only place an edit is recorded, so
 * an agent edit, a hand edit and `propose_agent` all count with no hook at each call. Every write goes
 * through one queue, so a watcher read never sees an apply half done.
 */
export function openRosterHistory(project: Pick<Project, "root" | "onPathChange">, options: Options = {}) {
  const { appDir = appSkillsDir(), now = Date.now, delayMs = CHANGE_DELAY_MS, onChange, graphs } = options;
  // The account roster's newest version, as last learned. Pushed with every state.
  let latest: number | undefined;
  let queue: Promise<unknown> = Promise.resolve();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const run = queue.then(work);
    queue = run.catch(() => {});
    return run;
  };

  async function save(state: ProjectRoster) {
    await writeProjectRoster(project.root, state);
    onChange?.(rosterState(state, latest));
  }

  /** Record the team the files say now, if it differs from the newest entry. */
  const sync = () =>
    serial(async () => {
      const state = await readProjectRoster(project.root);
      const next = recordChange(state, await readSnapshot(project.root, appDir), {
        now: now(),
        coalesce: true,
      });
      if (next !== state) await save(next);
    });

  project.onPathChange((relative) => {
    if (relative !== "lilac.toml" && !relative.startsWith(profilesFolder)) return;
    clearTimeout(timer);
    // A half-typed edit is not a team yet. The next save tries again.
    timer = setTimeout(() => void sync().catch(() => {}), delayMs);
  });

  /**
   * Make the project's team this snapshot, and record it as its own entry. The snapshot waits in the file
   * until the files and the channel agree, so a crash in between is finished when the project opens.
   */
  function apply(snapshot: RosterSnapshot, note: string, live?: LiveRoster, from?: RosterRef) {
    return serial(async () => {
      checkSnapshot(snapshot);
      await live?.check(snapshot);
      const state = await readProjectRoster(project.root);
      // The copy's hash is filled in once the files say the team, because that is what "edited" compares.
      const origin = from ? { ...from, sha: "" } : state.from;
      await writeProjectRoster(project.root, { ...state, from: origin, apply: snapshot, applyNote: note });
      await applySnapshot(project.root, snapshot, appDir);
      // The graphs come before the swap, so the agents start with the graphs they are told about.
      const graphLine = graphs ? describeGraphs(await graphs(snapshot)) : "";
      await live?.swap(snapshot);
      const { apply: _done, applyNote: _note, ...rest } = state;
      const team = await readSnapshot(project.root, appDir);
      if (from && from.name !== state.from?.name) latest = undefined;
      await save(
        recordChange({ ...rest, from: from ? { ...from, sha: snapshotHash(team) } : state.from }, team, {
          note: graphLine ? `${note}. ${graphLine}` : note,
          now: now(),
          coalesce: false,
        }),
      );
    });
  }

  /** The team was saved to the account as `ref`: from now on the project is in sync with it. */
  const markSaved = (ref: RosterRef) =>
    serial(async () => {
      const state = await readProjectRoster(project.root);
      const team = await readSnapshot(project.root, appDir);
      latest = ref.version;
      await save({
        ...recordChange(state, team, { now: now(), coalesce: true }),
        from: { ...ref, sha: snapshotHash(team) },
      });
    });

  // Reads after any edit that is still in the queue, so the answer matches the files.
  const state = async () => {
    await sync().catch(() => {});
    return rosterState(await readProjectRoster(project.root), latest);
  };

  async function restore(at: number, live?: LiveRoster) {
    const entry = (await readProjectRoster(project.root)).history.find((item) => item.at === at);
    if (!entry) throw new Error("That version is gone. The history keeps the last 10 changes.");
    await apply(entry.snapshot, `Restored: ${entry.note}`, live);
    return state();
  }

  return {
    sync,
    apply,
    markSaved,
    state,
    restore,
    /** The team the files say now, and the roster it came from. */
    team: async () => ({
      snapshot: await readSnapshot(project.root, appDir),
      from: (await readProjectRoster(project.root)).from,
    }),
    setLatest(version: number | undefined) {
      latest = version;
    },
  };
}
