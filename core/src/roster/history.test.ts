import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { Channel } from "../channel/engine.js";
import { rosterFromConfig } from "../channel/roster.js";
import type { ProjectConfig } from "../project.js";
import type { ChannelMessage, RosterSnapshot, RosterState } from "../protocol.js";
import { Trace } from "../trace.js";
import { emptyProject, removeAll, teamProject } from "./fake-team.test-helper.js";
import { openRosterHistory } from "./history.js";
import { liveRoster } from "./live.js";
import { applySnapshot, readSnapshot, snapshotHash } from "./snapshot.js";
import {
  COALESCE_MS,
  finishPendingApply,
  HISTORY_MAX,
  readProjectRoster,
  writeProjectRoster,
} from "./state.js";

const MINUTE = 60 * 1000;
const READER = {
  name: "Reader",
  role: "Reader",
  harness: "codex",
  color: "#d4a58a",
  coordinator: false,
} as const;

/** The history of a scratch team, with a clock the test moves and a stand-in for the file watcher. */
async function watched() {
  const { root, appDir } = await teamProject();
  const clock = { time: 1_000_000 };
  let touch: (relative: string) => void = () => {};
  const changes: RosterState[] = [];
  const history = openRosterHistory(
    { root, onPathChange: (listener) => (touch = listener) },
    { appDir, now: () => clock.time, delayMs: 5, onChange: (state) => changes.push(state) },
  );
  /** A team edit, as an agent edit or a hand edit leaves it: files change, then the watcher notices. */
  const edit = async (change: (snapshot: RosterSnapshot) => RosterSnapshot, wait = 0) => {
    clock.time += wait;
    await applySnapshot(root, change(await readSnapshot(root, appDir)), appDir);
    await history.sync();
  };
  return { root, appDir, clock, history, changes, edit, touch: (relative: string) => touch(relative) };
}

const notes = async (history: { state(): Promise<RosterState> }) =>
  (await history.state()).history.map((entry) => entry.note);

const withReader = (snapshot: RosterSnapshot): RosterSnapshot => ({
  ...snapshot,
  agents: [...snapshot.agents, { member: READER, profile: "" }],
});

test("a removed agent comes back with its profile", async () => {
  const w = await watched();
  try {
    const theoryFile = path.join(w.root, ".lilac", "profiles", "Theory.md");
    const profile = await readFile(theoryFile, "utf8");
    await w.history.sync();
    await w.edit((snapshot) => ({ ...snapshot, agents: snapshot.agents.slice(0, 1) }), 60 * MINUTE);
    assert.deepEqual(await notes(w.history), ["Started with 2 agents", "Removed Theory"]);
    await assert.rejects(readFile(theoryFile, "utf8"), /ENOENT/);

    const [start] = (await w.history.state()).history;
    assert.ok(start);
    w.clock.time += MINUTE;
    const restored = await w.history.restore(start.at);

    assert.equal(await readFile(theoryFile, "utf8"), profile);
    assert.deepEqual(
      restored.history.map((entry) => entry.agents.map((agent) => agent.name)),
      [["Lead", "Theory"], ["Lead"], ["Lead", "Theory"]],
    );
    assert.equal(restored.history.at(-1)?.note, "Restored: Started with 2 agents");
    assert.equal(w.changes.at(-1)?.history.length, 3);
  } finally {
    await removeAll(w.root, w.appDir);
  }
});

test("changes within ten minutes share one entry, and the first entry is never replaced", async () => {
  const w = await watched();
  try {
    await w.history.sync();
    await w.edit(withReader, 60 * MINUTE);
    await w.edit((snapshot) => {
      const [lead, theory, reader] = snapshot.agents;
      assert.ok(lead && theory && reader);
      return {
        ...snapshot,
        agents: [lead, { ...theory, member: { ...theory.member, model: "gpt-6" } }, reader],
      };
    }, 5 * MINUTE);
    assert.deepEqual(await notes(w.history), ["Started with 2 agents", "Added Reader, changed Theory"]);

    await w.edit((snapshot) => ({ ...snapshot, agents: snapshot.agents.slice(0, 2) }), COALESCE_MS + MINUTE);
    assert.deepEqual(await notes(w.history), [
      "Started with 2 agents",
      "Added Reader, changed Theory",
      "Removed Reader",
    ]);
  } finally {
    await removeAll(w.root, w.appDir);
  }
});

test("a change that undoes the entry before it removes the newest entry, and an unchanged team adds none", async () => {
  const w = await watched();
  try {
    await w.history.sync();
    await w.edit(withReader, 60 * MINUTE);
    await w.edit((snapshot) => ({ ...snapshot, agents: snapshot.agents.slice(0, 2) }), MINUTE);
    assert.deepEqual(await notes(w.history), ["Started with 2 agents"]);
    const changes = w.changes.length;
    await w.history.sync();
    assert.equal(w.changes.length, changes);
  } finally {
    await removeAll(w.root, w.appDir);
  }
});

test("the history keeps the last ten", async () => {
  const w = await watched();
  try {
    await w.history.sync();
    for (let n = 0; n < 12; n++) {
      await w.edit(
        (snapshot) => ({
          ...snapshot,
          agents: snapshot.agents.map((agent) =>
            agent.member.name === "Theory"
              ? { ...agent, member: { ...agent.member, role: `Theory ${n}` } }
              : agent,
          ),
        }),
        COALESCE_MS + MINUTE,
      );
    }
    assert.equal((await readProjectRoster(w.root)).history.length, HISTORY_MAX);
  } finally {
    await removeAll(w.root, w.appDir);
  }
});

test("the watcher records an edit once the files go quiet", async () => {
  const w = await watched();
  try {
    await w.history.sync();
    await applySnapshot(w.root, withReader(await readSnapshot(w.root, w.appDir)), w.appDir);
    w.clock.time += 60 * MINUTE;
    w.touch("README.md");
    w.touch("lilac.toml");
    w.touch(path.join(".lilac", "profiles", "Theory.md"));
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.deepEqual(await notes(w.history), ["Started with 2 agents", "Added Reader"]);
  } finally {
    await removeAll(w.root, w.appDir);
  }
});

/** A real channel on the project's team, with a turn that never finishes until `release` is called. */
function channelFor(config: ProjectConfig, opened: ChannelMessage[] = []) {
  let release = () => {};
  const channel = new Channel({
    roster: rosterFromConfig(config),
    trace: new Trace(),
    readSummary: async () => "",
    cwd: async () => "/project",
    run: () => new Promise<string>((resolve) => (release = () => resolve("ok"))),
    emit: () => {},
    opened,
    now: () => 0,
  });
  return { channel, release: () => release() };
}

const config = async (root: string, appDir: string): Promise<ProjectConfig> => ({
  agent: (await readSnapshot(root, appDir)).agents.map((agent) => agent.member),
});

test("an apply is refused while an agent is in a turn, and nothing changes", async () => {
  const w = await watched();
  try {
    const project = { config: await config(w.root, w.appDir) };
    const { channel, release } = channelFor(project.config);
    const live = liveRoster({ project, channel, sessions: { drop: async () => {} } });
    channel.send("@Theory work on this");
    const before = await readFile(path.join(w.root, "lilac.toml"), "utf8");

    await assert.rejects(
      w.history.apply(withReader(await readSnapshot(w.root, w.appDir)), "Added Reader", live),
      /Theory is in a turn/,
    );
    assert.equal(await readFile(path.join(w.root, "lilac.toml"), "utf8"), before);
    assert.equal((await readProjectRoster(w.root)).apply, undefined);
    release();
    await channel.settled();
  } finally {
    await removeAll(w.root, w.appDir);
  }
});

test("an apply is refused while an open thread needs an agent the team lacks", async () => {
  const w = await watched();
  try {
    const project = { config: await config(w.root, w.appDir) };
    const thread: ChannelMessage = {
      id: "1",
      from: "Lead",
      to: "channel",
      kind: "thread",
      text: "damping",
      time: 1,
      thread: "damping",
      threadStatus: "open",
      audience: ["Lead", "Theory"],
    };
    const { channel } = channelFor(project.config, [thread]);
    const live = liveRoster({ project, channel, sessions: { drop: async () => {} } });
    const smaller = { agents: (await readSnapshot(w.root, w.appDir)).agents.slice(0, 1) };

    await assert.rejects(w.history.apply(smaller, "Removed Theory", live), /thread "damping" needs Theory/);
    await w.history.apply(withReader(await readSnapshot(w.root, w.appDir)), "Added Reader", live);
    assert.deepEqual(
      channel.roster().map((member) => member.name),
      ["Lead", "Theory", "Reader"],
    );
  } finally {
    await removeAll(w.root, w.appDir);
  }
});

test("a live apply swaps the channel: a changed launch gets a fresh session, an agent that left is dropped", async () => {
  const w = await watched();
  try {
    const project = { config: await config(w.root, w.appDir) };
    const { channel } = channelFor(project.config);
    const dropped: string[] = [];
    const live = liveRoster({
      project,
      channel,
      sessions: { drop: async (name) => void dropped.push(name) },
    });
    const current = await readSnapshot(w.root, w.appDir);
    const [lead, theory] = current.agents;
    assert.ok(lead && theory);

    await w.history.apply(
      {
        agents: [
          { ...lead, member: { ...lead.member, role: "Chief" } },
          { member: READER, profile: "" },
        ],
      },
      "Swapped the team",
      live,
    );
    assert.deepEqual(
      channel.roster().map((member) => [member.name, member.role]),
      [
        ["Lead", "Chief"],
        ["Reader", "Reader"],
      ],
    );
    assert.deepEqual(dropped, ["Theory"]);
    assert.deepEqual(
      project.config.agent?.map((row) => row.name),
      ["Lead", "Reader"],
    );
    assert.equal((await notes(w.history)).at(-1), "Swapped the team");
  } finally {
    await removeAll(w.root, w.appDir);
  }
});

test("an apply that stopped half way is finished when the project opens", async () => {
  const { root: source, appDir } = await teamProject();
  const target = await emptyProject();
  try {
    const snapshot = await readSnapshot(source, appDir);
    // The crash: the state file holds the team, and only one of the files was written.
    await writeFile(path.join(target, "lilac.toml"), "");
    await writeProjectRoster(target, {
      from: { name: "theory-team", version: 3, sha: "abc" },
      apply: snapshot,
      history: [],
    });
    await applySnapshot(target, { agents: snapshot.agents.slice(0, 1) }, appDir);

    await finishPendingApply(target, { appDir, now: () => 5 });

    assert.deepEqual(await readSnapshot(target, appDir), snapshot);
    const state = await readProjectRoster(target);
    assert.equal(state.apply, undefined);
    assert.deepEqual(
      state.history.map((entry) => [entry.at, entry.note]),
      [[5, "Picked theory-team v3"]],
    );
    assert.deepEqual(state.from, {
      name: "theory-team",
      version: 3,
      sha: snapshotHash(snapshot),
    });
  } finally {
    await removeAll(source, target, appDir);
  }
});

test("a team that cannot apply is dropped from the state file instead of failing every open", async () => {
  const target = await emptyProject();
  try {
    await writeProjectRoster(target, { apply: { agents: [] }, history: [] });
    await assert.rejects(finishPendingApply(target), /1 to 24 agents/);
    assert.equal((await readProjectRoster(target)).apply, undefined);
  } finally {
    await removeAll(target);
  }
});
