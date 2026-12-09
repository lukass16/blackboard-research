import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { GraphAccount } from "../graph/clones.js";
import { GRAPH_FILE, initGraph } from "../graph/store.js";
import { world } from "../graph/sync-world.test-helper.js";
import { writeProfile } from "../profiles/store.js";
import { controlPlane } from "../remote/api.js";
import { nodeFetch } from "../remote/net.js";
import { emptyProject, teamProject } from "./fake-team.test-helper.js";
import { cloneRosterGraphs, rosterGraphs } from "./graphs.js";
import { openRosterHistory } from "./history.js";
import { readSnapshot } from "./snapshot.js";
import { finishPendingApply, readProjectRoster, writeProjectRoster } from "./state.js";

const ROW = {
  id: "alpha",
  list: "items",
  content: "---\ntitle: Alpha\nlinks:\n  - https://example.com/alpha\n---\n",
  columns: {},
};

/** A team whose Theory is assigned `graphs`, as a snapshot. */
async function teamWith(graphs: string[]) {
  const { root, appDir } = await teamProject();
  await writeProfile(root, "Theory", { traits: [], skills: [], graphs, body: "Read." });
  return { snapshot: await readSnapshot(root, appDir), appDir, root };
}

test("a graph the account has and this machine lacks is cloned; one the account lacks is reported", async () => {
  const sync = await world();
  const remote = controlPlane({ server: sync.server.origin, token: "token-test", fetch: nodeFetch });
  const account = async (): Promise<GraphAccount> => ({ server: sync.server.origin, remote });
  sync.server.seed("reading", [ROW]);
  sync.server.seed("shared", [ROW]);
  const { snapshot } = await teamWith(["reading", "personal:shared", "ghost"]);
  const project = await mkdtemp(path.join(tmpdir(), "lilac-roster-graphs-"));
  const personalDir = path.join(project, "personal");
  try {
    assert.deepEqual(rosterGraphs(snapshot), ["reading", "personal:shared", "ghost"]);
    const report = await cloneRosterGraphs(project, snapshot, { account, personalDir });
    assert.deepEqual(report, { cloned: ["reading", "personal:shared"], missing: ["ghost"] });

    // Project graphs land in the project, personal ones in the app folder, rows included.
    const cloned = await readFile(
      path.join(project, ".lilac", "graphs", "reading", "items", "alpha.md"),
      "utf8",
    );
    assert.match(cloned, /title: Alpha/);
    assert.match(await readFile(path.join(personalDir, "shared", GRAPH_FILE), "utf8"), /shared/);
    await assert.rejects(readFile(path.join(project, ".lilac", "graphs", "ghost", GRAPH_FILE)));
  } finally {
    await sync.close();
    await rm(project, { recursive: true });
  }
});

test("a graph already on this machine is left alone, and nobody signed in leaves the rest out", async () => {
  const sync = await world();
  const remote = controlPlane({ server: sync.server.origin, token: "token-test", fetch: nodeFetch });
  const account = async (): Promise<GraphAccount> => ({ server: sync.server.origin, remote });
  sync.server.seed("reading", [ROW]);
  const { snapshot } = await teamWith(["reading", "notes"]);
  const project = await mkdtemp(path.join(tmpdir(), "lilac-roster-graphs-"));
  const personalDir = path.join(project, "personal");
  try {
    // `reading` is already a clone here with its own unsynced row: it is not touched.
    const local = path.join(project, ".lilac", "graphs", "reading");
    await initGraph(local, "reading");
    await mkdir(path.join(local, "items"), { recursive: true });
    await writeFile(path.join(local, "items", "mine.md"), "---\ntitle: Mine\n---\n");

    const signedOut = await cloneRosterGraphs(project, snapshot, { personalDir });
    assert.deepEqual(signedOut, { cloned: [], missing: ["notes"] });
    const signedIn = await cloneRosterGraphs(project, snapshot, { account, personalDir });
    assert.deepEqual(signedIn, { cloned: [], missing: ["notes"] });
    assert.match(await readFile(path.join(local, "items", "mine.md"), "utf8"), /Mine/);
    await assert.rejects(readFile(path.join(local, "items", "alpha.md")));
  } finally {
    await sync.close();
    await rm(project, { recursive: true });
  }
});

test("a team applied with graphs says so in its history line", async () => {
  const sync = await world();
  const remote = controlPlane({ server: sync.server.origin, token: "token-test", fetch: nodeFetch });
  const account = async (): Promise<GraphAccount> => ({ server: sync.server.origin, remote });
  sync.server.seed("reading", [ROW]);
  const { snapshot, appDir } = await teamWith(["reading", "ghost"]);
  const project = await emptyProject();
  const personalDir = path.join(project, "personal");
  try {
    await writeProjectRoster(project, {
      from: { name: "theory-team", version: 1, sha: "" },
      apply: snapshot,
      history: [],
    });
    await finishPendingApply(project, {
      appDir,
      now: () => 1,
      graphs: (team) => cloneRosterGraphs(project, team, { account, personalDir }),
    });
    const { history } = await readProjectRoster(project);
    assert.equal(
      history.at(-1)?.note,
      "Picked theory-team v1. Cloned graphs: reading. Graphs not on this account: ghost.",
    );
  } finally {
    await sync.close();
    await rm(project, { recursive: true });
  }
});

test("a live apply clones the graphs too, before the swap", async () => {
  const sync = await world();
  const remote = controlPlane({ server: sync.server.origin, token: "token-test", fetch: nodeFetch });
  const account = async (): Promise<GraphAccount> => ({ server: sync.server.origin, remote });
  sync.server.seed("reading", [ROW]);
  const { snapshot, appDir } = await teamWith(["reading"]);
  const project = await emptyProject();
  const personalDir = path.join(project, "personal");
  const order: string[] = [];
  const history = openRosterHistory(
    { root: project, onPathChange: () => {} },
    { appDir, now: () => 1, graphs: (team) => cloneRosterGraphs(project, team, { account, personalDir }) },
  );
  try {
    await history.apply(snapshot, "Picked theory-team v1", {
      check: async () => {},
      swap: async () => {
        order.push(await readFile(path.join(project, ".lilac", "graphs", "reading", GRAPH_FILE), "utf8"));
      },
    });
    assert.match(order[0] ?? "", /reading/);
    assert.match((await readProjectRoster(project)).history.at(-1)?.note ?? "", /Cloned graphs: reading\./);
  } finally {
    await sync.close();
    await rm(project, { recursive: true });
  }
});
