import assert from "node:assert/strict";
import { test } from "node:test";
import { type ApiError, controlPlane } from "../remote/api.js";
import { nodeFetch } from "../remote/net.js";
import { startFakeRosters } from "./fake-rosters.test-helper.js";
import { emptyProject, removeAll, teamProject } from "./fake-team.test-helper.js";
import { openRosterHistory } from "./history.js";
import { openRosterRemote, type RosterAccount } from "./remote.js";
import { applySnapshot, readSnapshot, snapshotHash } from "./snapshot.js";

const READER = {
  name: "Reader",
  role: "Reader",
  harness: "codex",
  color: "#d4a58a",
  coordinator: false,
} as const;

/** A project on the fake platform. `root` defaults to a new empty project. */
async function projectOn(
  server: { origin: string },
  appDir: string,
  root?: string,
  token: string | null = "token-test",
) {
  const dir = root ?? (await emptyProject());
  const account: RosterAccount = async () =>
    token ? { remote: controlPlane({ server: server.origin, token, fetch: nodeFetch }) } : undefined;
  const history = openRosterHistory({ root: dir, onPathChange: () => {} }, { appDir });
  const remote = openRosterRemote({
    history,
    account,
    live: () => ({ check: async () => {}, swap: async () => {} }),
  });
  return { root: dir, history, remote };
}

/** The project's team plus one more agent, as an edit leaves it. */
async function addReader(root: string, appDir: string) {
  const snapshot = await readSnapshot(root, appDir);
  await applySnapshot(
    root,
    { ...snapshot, agents: [...snapshot.agents, { member: READER, profile: "" }] },
    appDir,
  );
}

test("a first save makes v1, a second makes v2, and the project follows the roster", async () => {
  const server = await startFakeRosters();
  const { root, appDir } = await teamProject();
  try {
    const a = await projectOn(server, appDir, root);
    assert.equal((await a.remote.state()).from, undefined);

    const first = await a.remote.save({ name: "theory-team", baseVersion: 0, note: "first" });
    assert.deepEqual(
      [first.stale, first.state.from, first.state.edited, first.state.latest],
      [undefined, { name: "theory-team", version: 1 }, false, 1],
    );
    assert.equal(server.roster("theory-team")?.versions[0]?.note, "first");

    await addReader(root, appDir);
    assert.equal((await a.remote.state()).edited, true);
    const second = await a.remote.save({ name: "theory-team", baseVersion: 1 });
    assert.deepEqual([second.state.from?.version, second.state.edited, second.state.latest], [2, false, 2]);
    assert.equal(server.roster("theory-team")?.versions[1]?.snapshot.agents.length, 3);
  } finally {
    await server.close();
    await removeAll(root, appDir);
  }
});

test("a stale save is reported and writes nothing; saving on the version it names works", async () => {
  const server = await startFakeRosters();
  const { root, appDir } = await teamProject();
  try {
    const a = await projectOn(server, appDir, root);
    await a.remote.save({ name: "theory-team", baseVersion: 0 });
    server.seed("theory-team", await readSnapshot(root, appDir)); // another project's v2
    await addReader(root, appDir);

    const stale = await a.remote.save({ name: "theory-team", baseVersion: 1 });
    assert.equal(stale.stale, 2);
    assert.equal(stale.state.from?.version, 1);
    assert.equal(server.roster("theory-team")?.version, 2);

    const retried = await a.remote.save({ name: "theory-team", baseVersion: stale.stale });
    assert.equal(retried.stale, undefined);
    assert.equal(retried.state.from?.version, 3);

    const asNew = await a.remote.save({ name: "theory-reader", baseVersion: 0 });
    assert.deepEqual(asNew.state.from, { name: "theory-reader", version: 1 });
    assert.deepEqual(server.roster("theory-reader")?.forkOf, { name: "theory-team", version: 3 });
    await assert.rejects(a.remote.save({ name: "bad name", baseVersion: 0 }), /A roster name is/);
  } finally {
    await server.close();
    await removeAll(root, appDir);
  }
});

test("another project pulls the same team, then follows updates and resets", async () => {
  const server = await startFakeRosters();
  const { root: source, appDir } = await teamProject();
  try {
    const a = await projectOn(server, appDir, source);
    await a.remote.save({ name: "theory-team", baseVersion: 0 });
    const b = await projectOn(server, appDir);

    const picked = await b.remote.pull({ name: "theory-team" });
    assert.deepEqual(
      [picked.from, picked.edited, picked.latest],
      [{ name: "theory-team", version: 1 }, false, 1],
    );
    assert.equal(
      snapshotHash(await readSnapshot(b.root, appDir)),
      snapshotHash(await readSnapshot(source, appDir)),
    );
    assert.equal(picked.history.at(-1)?.note, "Picked theory-team v1");

    await addReader(source, appDir);
    await a.remote.save({ name: "theory-team", baseVersion: 1 });
    await addReader(b.root, appDir);
    const behind = await b.remote.state();
    assert.deepEqual([behind.from?.version, behind.latest, behind.edited], [1, 2, true]);

    const reset = await b.remote.pull({ name: "theory-team", version: 1 });
    assert.deepEqual([reset.edited, reset.history.at(-1)?.note], [false, "Reset to theory-team v1"]);
    const pulled = await b.remote.pull({ name: "theory-team" });
    assert.deepEqual([pulled.from?.version, pulled.history.at(-1)?.note], [2, "Pulled theory-team v2"]);
    assert.equal((await readSnapshot(b.root, appDir)).agents.length, 3);

    await assert.rejects(
      b.remote.pull({ name: "theory-team", version: 9 }),
      /theory-team v9 is no longer kept/,
    );
    await assert.rejects(b.remote.pull({ name: "nope" }), /No roster nope/);
    await removeAll(b.root);
  } finally {
    await server.close();
    await removeAll(source, appDir);
  }
});

test("a roster list shows each team as colors, and only the caller's own", async () => {
  const server = await startFakeRosters();
  const { root, appDir } = await teamProject();
  try {
    const a = await projectOn(server, appDir, root);
    await a.remote.save({ name: "theory-team", baseVersion: 0 });
    server.seed("theirs", await readSnapshot(root, appDir), "someone");
    const list = await a.remote.list();
    assert.deepEqual(
      list.map((roster) => [roster.name, roster.version, roster.agents.map((agent) => agent.color)]),
      [["theory-team", 1, ["#e6e6e6", "#8eb4d4"]]],
    );
  } finally {
    await server.close();
    await removeAll(root, appDir);
  }
});

test("signed out, the team and its history still work and the platform calls say how to sign in", async () => {
  const server = await startFakeRosters();
  const { root, appDir } = await teamProject();
  try {
    const out = await projectOn(server, appDir, root, null);
    const state = await out.remote.state();
    assert.deepEqual(
      [state.from, state.edited, state.latest, state.history.length],
      [undefined, false, undefined, 1],
    );
    for (const call of [
      out.remote.list(),
      out.remote.save({ name: "theory-team", baseVersion: 0 }),
      out.remote.pull({ name: "theory-team" }),
    ])
      await assert.rejects(call, /Not signed in\. Run `lilac login`\./);
    assert.equal(server.requests.length, 0);
  } finally {
    await server.close();
    await removeAll(root, appDir);
  }
});

test("the client speaks the contract: versions keep the last 10, a stale save names the version, delete removes all", async () => {
  const server = await startFakeRosters();
  const { root, appDir } = await teamProject();
  try {
    const api = controlPlane({ server: server.origin, token: "token-test", fetch: nodeFetch });
    const snapshot = await readSnapshot(root, appDir);
    for (let version = 0; version < 11; version++)
      await api.saveRoster("team", { baseVersion: version, snapshot, note: `v${version + 1}` });

    const versions = await api.rosterVersions("team");
    assert.deepEqual(
      [versions.length, versions[0]?.version, versions.at(-1)?.version, versions[0]?.note],
      [10, 11, 2, "v11"],
    );
    await assert.rejects(api.getRoster("team", 1), (error: ApiError) => error.status === 404);
    assert.equal((await api.getRoster("team", 2)).version, 2);
    await assert.rejects(
      api.saveRoster("team", { baseVersion: 3, snapshot }),
      (error: ApiError) => error.status === 409 && error.code === "stale" && error.version === 11,
    );
    await assert.rejects(
      api.saveRoster("dupes", {
        baseVersion: 0,
        snapshot: { agents: [...snapshot.agents, ...snapshot.agents] },
      }),
      (error: ApiError) => error.status === 400,
    );

    await api.deleteRoster("team");
    await assert.rejects(api.getRoster("team"), (error: ApiError) => error.status === 404);
    await assert.rejects(api.deleteRoster("team"), (error: ApiError) => error.status === 404);
  } finally {
    await server.close();
    await removeAll(root, appDir);
  }
});
