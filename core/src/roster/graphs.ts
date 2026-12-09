import { stat } from "node:fs/promises";
import path from "node:path";
import type { GraphAccount } from "../graph/clones.js";
import { GRAPH_FILE, GRAPHS_DIR } from "../graph/store.js";
import { cloneGraph } from "../graph/sync.js";
import { parseProfile } from "../profiles/store.js";
import { graphLabel, isPersonalGraph, type RosterSnapshot } from "../protocol.js";

/** What an apply did about the graphs its agents are assigned. A roster carries graph names, never rows. */
export type GraphReport = {
  /** Graphs this machine lacked and the account has: now cloned. */
  cloned: string[];
  /** Graphs that could not be cloned: not on the account, or nobody is signed in. They stay named on the profile. */
  missing: string[];
};

/** The graph refs any agent of the team is assigned, once each. */
export const rosterGraphs = (snapshot: RosterSnapshot) => [
  ...new Set(snapshot.agents.flatMap(({ profile }) => parseProfile(profile).graphs ?? [])),
];

/**
 * Bring this machine the graphs a team names. A graph it already has is left alone (graph sync owns its rows).
 * One it lacks is cloned from the account: project graphs into the project, `personal:` ones into `personalDir`.
 * A name the account lacks is not an error: the team still applies, and the name is reported.
 */
export async function cloneRosterGraphs(
  root: string,
  snapshot: RosterSnapshot,
  { account, personalDir }: { account?: () => Promise<GraphAccount | undefined>; personalDir: string },
): Promise<GraphReport> {
  const report: GraphReport = { cloned: [], missing: [] };
  const signedIn = await account?.();
  for (const ref of rosterGraphs(snapshot)) {
    const name = graphLabel(ref);
    const dir = path.join(isPersonalGraph(ref) ? personalDir : path.join(root, GRAPHS_DIR), name);
    if (await stat(path.join(dir, GRAPH_FILE)).catch(() => undefined)) continue;
    try {
      if (!signedIn) throw new Error("not signed in");
      await cloneGraph({ dir, name, server: signedIn.server, remote: signedIn.remote });
      report.cloned.push(ref);
    } catch {
      report.missing.push(ref);
    }
  }
  return report;
}

/** The history line's tail: what was cloned and what was left out, or nothing when no graph is involved. */
export const describeGraphs = ({ cloned, missing }: GraphReport) =>
  [
    cloned.length > 0 ? `Cloned graphs: ${cloned.map(graphLabel).join(", ")}.` : "",
    missing.length > 0 ? `Graphs not on this account: ${missing.map(graphLabel).join(", ")}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
