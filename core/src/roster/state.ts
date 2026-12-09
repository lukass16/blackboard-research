import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { RosterSnapshot } from "../protocol.js";
import type { RosterRef } from "../remote/wire.js";
import { appSkillsDir } from "../skills/library.js";
import { describeGraphs, type GraphReport } from "./graphs.js";
import { applySnapshot, canonicalJson, readSnapshot, snapshotHash } from "./snapshot.js";

/**
 * `.lilac/roster.json`: this project's side of its team. It is local (git ignores it), and the running team
 * is still read from `lilac.toml` and `.lilac/profiles/`. This file only remembers where the team came from,
 * a team waiting to be applied, and the last few teams.
 */

/** The account roster a project's team was copied from. `sha` is `snapshotHash` of the copy. */
export type RosterOrigin = RosterRef & { sha: string };

/** The team after one change. Restoring an entry puts that team back. */
export type RosterHistoryEntry = { at: number; note: string; snapshot: RosterSnapshot };

export type ProjectRoster = {
  from?: RosterOrigin;
  /** A team the launcher left to apply when the project opens, or one an apply had not finished. */
  apply?: RosterSnapshot;
  applyNote?: string;
  /** Newest last. */
  history: RosterHistoryEntry[];
};

/** Most entries kept. The platform keeps the same number of versions per roster. */
export const HISTORY_MAX = 10;
/** A change this soon after the newest entry replaces it, so one editing session is one line. */
export const COALESCE_MS = 10 * 60 * 1000;

const stateFile = (root: string) => path.join(root, ".lilac", "roster.json");

/** A missing or unreadable file is an empty history: it is a convenience, never the team itself. */
export async function readProjectRoster(root: string): Promise<ProjectRoster> {
  try {
    const state = JSON.parse(await readFile(stateFile(root), "utf8")) as ProjectRoster;
    return { ...state, history: Array.isArray(state.history) ? state.history : [] };
  } catch {
    return { history: [] };
  }
}

/** Written beside the target and renamed, so a crash leaves the old file whole. */
export async function writeProjectRoster(root: string, state: ProjectRoster) {
  const file = stateFile(root);
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  await writeFile(tmp, `${JSON.stringify(state, null, 2)}\n`);
  await rename(tmp, file);
}

/** One line on what differs between two teams, for the history list: "Added Checker, changed Theory". */
export function describeChange(before: RosterSnapshot | undefined, after: RosterSnapshot): string {
  if (!before) {
    const count = after.agents.length;
    return `Started with ${count} agent${count === 1 ? "" : "s"}`;
  }
  const was = new Map(before.agents.map((agent) => [agent.member.name.toLowerCase(), agent]));
  const is = new Map(after.agents.map((agent) => [agent.member.name.toLowerCase(), agent]));
  const names = (agents: Iterable<RosterSnapshot["agents"][number]>) =>
    [...agents].map((agent) => agent.member.name).join(" and ");
  const added = after.agents.filter((agent) => !was.has(agent.member.name.toLowerCase()));
  const removed = before.agents.filter((agent) => !is.has(agent.member.name.toLowerCase()));
  const changed = after.agents.filter((agent) => {
    const old = was.get(agent.member.name.toLowerCase());
    return old && canonicalJson(old) !== canonicalJson(agent);
  });
  const parts = [
    added.length > 0 ? `added ${names(added)}` : "",
    removed.length > 0 ? `removed ${names(removed)}` : "",
    changed.length > 0 ? `changed ${names(changed)}` : "",
  ].filter(Boolean);
  if (parts.length === 0)
    parts.push(
      canonicalJson(before.skills) === canonicalJson(after.skills) ? "changed team" : "changed skills",
    );
  const line = parts.join(", ");
  return line[0]?.toUpperCase() + line.slice(1);
}

/**
 * Add `snapshot` to the history. Same team as the newest entry changes nothing. With `coalesce`, a change
 * within `COALESCE_MS` of the newest entry replaces it (never the first, which is where the history began),
 * and a change that undoes the entry before it removes the newest instead. An explicit `note` wins.
 */
export function recordChange(
  state: ProjectRoster,
  snapshot: RosterSnapshot,
  { note, now, coalesce }: { note?: string; now: number; coalesce: boolean },
): ProjectRoster {
  const newest = state.history.at(-1);
  if (newest && snapshotHash(newest.snapshot) === snapshotHash(snapshot)) return state;
  const replace =
    coalesce && newest !== undefined && state.history.length >= 2 && now - newest.at < COALESCE_MS;
  const kept = replace ? state.history.slice(0, -1) : state.history;
  const before = kept.at(-1);
  if (replace && before && snapshotHash(before.snapshot) === snapshotHash(snapshot))
    return { ...state, history: kept };
  const entry = { at: now, note: note ?? describeChange(before?.snapshot, snapshot), snapshot };
  return { ...state, history: [...kept, entry].slice(-HISTORY_MAX) };
}

/**
 * Finish a team that was left to apply: the launcher wrote it for a new project, or an apply stopped half way.
 * Runs before the project is read, so the channel starts with the new team. Safe to run again.
 */
export async function finishPendingApply(
  root: string,
  {
    appDir = appSkillsDir(),
    now = Date.now,
    graphs,
  }: {
    appDir?: string;
    now?: () => number;
    graphs?: (snapshot: RosterSnapshot) => Promise<GraphReport>;
  } = {},
) {
  const { apply, applyNote, ...state } = await readProjectRoster(root);
  if (!apply) return;
  try {
    await applySnapshot(root, apply, appDir);
  } catch (error) {
    // A snapshot that cannot apply would fail on every open, so it is dropped.
    await writeProjectRoster(root, state);
    throw error;
  }
  const picked = applyNote ?? (state.from ? `Picked ${state.from.name} v${state.from.version}` : undefined);
  // Graphs are cloned from the account, so an apply that was left half done does it again on the next open.
  const graphLine = graphs ? describeGraphs(await graphs(apply)) : "";
  const note = picked && graphLine ? `${picked}. ${graphLine}` : picked;
  const team = await readSnapshot(root, appDir);
  // The hash is of the team as the files read it, so a team just picked is not "edited".
  const from = state.from && { ...state.from, sha: snapshotHash(team) };
  await writeProjectRoster(
    root,
    recordChange({ ...state, from }, team, { note, now: now(), coalesce: false }),
  );
}
