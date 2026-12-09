import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { ApiError } from "../remote/api.js";
import { Trace } from "../trace.js";
import { saveAgentEdit } from "./edit-agent.js";
import { Channel, type ChannelTurn } from "./engine.js";
import { type FakeProjects, startFakeProjects } from "./fake-projects.test-helper.js";
import { appendChannel, loadChannel } from "./log.js";
import { rosterFromConfig } from "./roster.js";
import {
  deleteSyncedCopy,
  followSyncProject,
  joinEnvironment,
  openChannelSync,
  readSyncState,
  turnSyncOff,
  turnSyncOn,
} from "./sync.js";

/** One machine: a folder, a channel that saves to it, and a sync loop against the fake platform. */
async function machine(
  fake: FakeProjects,
  onError: (error: unknown) => void = () => {},
  folder?: string,
  machineId = "mac",
  run: (turn: ChannelTurn) => Promise<string> = async () => "ok",
) {
  const root = folder ?? (await mkdtemp(path.join(tmpdir(), "lilac-sync-")));
  const channel = new Channel({
    roster: rosterFromConfig({}),
    trace: new Trace(),
    readSummary: async () => "",
    cwd: async () => root,
    run,
    runsHere: (agent) => sync.runsHere(agent),
    // Like the core: a new line is sent at once.
    emit: (event) => event.kind === "message" && sync.nudge(),
    persist: (message) => appendChannel(root, message),
    opened: await loadChannel(root),
  });
  const sync = await openChannelSync({
    root,
    channel,
    account: async () => ({ server: "http://fake", remote: fake.as(machineId) }),
    placementMs: 50,
    pullWaitSeconds: 1,
    retryMs: [10],
    onError,
  });
  return { root, channel, sync };
}

/** What `turnSyncOn` or a worker's join writes, then the core noticing it. */
async function follow(side: { root: string; sync: { reload(): Promise<void> } }, project: string) {
  await followSyncProject(side.root, "http://fake", project);
  await side.sync.reload();
}

const until = async (done: () => boolean) => {
  for (let tries = 0; !done(); tries++) {
    assert.ok(tries < 200, "timed out");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};
const texts = (channel: Channel) => channel.history().map((line) => line.text);

test("two cores end with the same lines, also after both wrote offline", async () => {
  const fake = startFakeProjects();
  const { id } = await fake.remote.createSyncProject("demo");
  const a = await machine(fake);
  const b = await machine(fake);
  try {
    // Offline from the start: each side writes alone.
    fake.server.offline = true;
    await follow(a, id);
    await follow(b, id);
    a.channel.send("from a one");
    b.channel.send("from b one");
    a.channel.send("from a two");
    await a.channel.settled();
    await b.channel.settled();
    assert.equal(a.sync.status().state === "synced", false);

    fake.server.offline = false;
    a.sync.nudge();
    b.sync.nudge();
    await until(() => texts(a.channel).length === texts(b.channel).length && texts(a.channel).length === 6);

    const chats = (channel: Channel) =>
      channel
        .history()
        .filter((line) => line.from === "user")
        .map((line) => line.text)
        .sort();
    assert.deepEqual(chats(a.channel), ["from a one", "from a two", "from b one"]);
    assert.deepEqual(chats(a.channel), chats(b.channel));
    // Ids carry the machine tag, so no two machines minted the same one.
    const ids = a.channel.history().map((line) => line.id);
    assert.equal(new Set(ids).size, ids.length);
    assert.ok(ids.every((line) => line.includes(".")));
    await until(() => a.sync.status().state === "synced" && b.sync.status().state === "synced");
  } finally {
    await a.sync.stop();
    await b.sync.stop();
    await rm(a.root, { recursive: true, force: true });
    await rm(b.root, { recursive: true, force: true });
  }
});

test("a retried send adds no repeats, and a restart resumes from sync.json", async () => {
  const fake = startFakeProjects();
  const { id } = await fake.remote.createSyncProject("demo");
  const a = await machine(fake);
  try {
    await follow(a, id);
    a.channel.send("hello");
    await a.channel.settled();
    a.sync.nudge();
    await until(() => a.sync.status().state === "synced" && fake.lines(id).length > 0);
    const held = fake.lines(id).length;

    // The same lines sent again are all skipped by id.
    const sent = a.channel.history().map((line) => ({ id: line.id, data: JSON.stringify(line) }));
    assert.equal((await fake.remote.sendLines(id, { lines: sent })).added, 0);
    assert.equal(fake.lines(id).length, held);

    // A new process reads the state back and neither resends nor re-imports. The pull has seen its own lines first.
    for (let tries = 0; (await readSyncState(a.root))?.seq !== held; tries++) {
      assert.ok(tries < 200, "timed out");
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await a.sync.stop();
    const state = await readSyncState(a.root);
    assert.equal(state?.project, id);
    assert.equal(state?.seq, held);
    assert.equal(state?.sent, a.channel.history().length);
    const sends = fake.server.sends;
    const again = await machine(fake, undefined, a.root);
    assert.deepEqual(
      JSON.parse(JSON.stringify(again.channel.history())),
      JSON.parse(JSON.stringify(a.channel.history())),
    );
    await until(() => again.sync.status().state === "synced");
    again.channel.send("after restart");
    await again.channel.settled();
    again.sync.nudge();
    await until(() => fake.lines(id).length === held + 2);
    assert.ok(fake.server.sends > sends);
    // The counter resumes above this machine's own earlier ids.
    assert.equal(
      new Set(again.channel.history().map((line) => line.id)).size,
      again.channel.history().length,
    );
    await again.sync.stop();
  } finally {
    await a.sync.stop();
    await rm(a.root, { recursive: true, force: true });
  }
});

test("lines are scrubbed of keys before they are sent", async () => {
  const fake = startFakeProjects();
  const { id } = await fake.remote.createSyncProject("demo");
  const a = await machine(fake);
  try {
    await follow(a, id);
    a.channel.send("my key is sk-ant-abcdefghijklmnop");
    await a.channel.settled();
    a.sync.nudge();
    await until(() => fake.lines(id).length > 0);
    assert.equal(
      fake.lines(id).some((line) => line.data.includes("sk-ant-")),
      false,
    );
    // The local file keeps what the person wrote.
    assert.equal(
      texts(a.channel).some((text) => text.includes("sk-ant-")),
      true,
    );
  } finally {
    await a.sync.stop();
    await rm(a.root, { recursive: true, force: true });
  }
});

test("a deleted project turns sync off, and the log keeps its lines", async () => {
  const fake = startFakeProjects();
  const { id } = await fake.remote.createSyncProject("demo");
  const errors: unknown[] = [];
  const a = await machine(fake, (error) => errors.push(error));
  try {
    await follow(a, id);
    a.channel.send("before");
    await a.channel.settled();
    a.sync.nudge();
    await until(() => a.sync.status().state === "synced" && fake.lines(id).length > 0);

    await fake.remote.deleteSyncProject(id);
    a.channel.send("after");
    await a.channel.settled();
    a.sync.nudge();
    await until(() => !a.sync.active());
    await a.sync.stop();
    assert.equal(await readSyncState(a.root), undefined);
    assert.equal(errors.length, 1);
    assert.equal(texts(a.channel).includes("after"), true);
    // New ids go back to plain counters, and a rename is allowed again.
    assert.match(a.channel.send("local again").id, /^\d+$/);
  } finally {
    await a.sync.stop();
    await rm(a.root, { recursive: true, force: true });
  }
});

test("an agent cannot be renamed while the chat is synced, but other edits go through to the usual checks", async () => {
  const input = {
    synced: () => true,
    name: "Theory",
    draft: { name: "Renamed" },
    // Refused before anything is touched, so nothing else is needed.
    channel: { busy: () => true },
  } as unknown as Parameters<typeof saveAgentEdit>[0];
  await assert.rejects(saveAgentEdit(input), /cannot be renamed while the chat is synced/);
  const same = { ...input, draft: { name: "theory" } } as typeof input;
  await assert.rejects(saveAgentEdit(same), /is in a turn/);
});

test("on creates the platform project once, off keeps it, and delete removes it", async () => {
  const fake = startFakeProjects();
  const account = { server: "http://fake", remote: fake.remote };
  const a = await machine(fake);
  try {
    assert.equal(a.sync.status().state, "off");
    const state = await turnSyncOn(a.root, account);
    await a.sync.reload();
    // A second `on` finds the file and makes no second project.
    assert.deepEqual(await turnSyncOn(a.root, account), state);
    assert.equal((await fake.remote.syncProject(state.project)).seq, 0);
    assert.equal(a.sync.active(), true);

    a.channel.send("shared");
    await a.channel.settled();
    a.sync.nudge();
    await until(() => a.sync.status().state === "synced" && fake.lines(state.project).length === 2);

    // Off stops following but the platform keeps its copy, and later progress does not bring the file back.
    await until(() => a.sync.placement() !== null);
    await turnSyncOff(a.root);
    await a.sync.reload();
    assert.equal(a.sync.status().state, "off");
    assert.equal(fake.lines(state.project).length, 2);
    await a.sync.stop();
    assert.equal(await readSyncState(a.root), undefined);

    // On again makes a fresh project; delete removes the platform copy and the file.
    const again = await turnSyncOn(a.root, account);
    assert.notEqual(again.project, state.project);
    await deleteSyncedCopy(a.root, account);
    await assert.rejects(fake.remote.syncProject(again.project), /No such project/);
    assert.equal(await readSyncState(a.root), undefined);
    // A copy that is already gone is fine.
    await deleteSyncedCopy(a.root, account);
  } finally {
    await a.sync.stop();
    await rm(a.root, { recursive: true, force: true });
  }
});

test("a line to an agent placed elsewhere is recorded, no turn starts here, and the lead sees it as working", async () => {
  const fake = startFakeProjects();
  fake.addMachine("mac", "Mac", false);
  fake.addMachine("cluster", "Cluster", true);
  const { id } = await fake.remote.createSyncProject("demo");
  await fake.remote.patchSyncProject(id, { home: "mac" });
  const ran: string[] = [];
  const prompts: string[] = [];
  const mac = await machine(fake, undefined, undefined, "mac", async (turn) => {
    ran.push(turn.member.name);
    if (turn.member.coordinator) prompts.push(turn.prompt);
    return "ok";
  });
  const cluster = await machine(fake, undefined, undefined, "cluster");
  try {
    await follow(mac, id);
    await follow(cluster, id);
    const placed = await mac.sync.place("Theory", "cluster");
    assert.deepEqual(placed?.placements, { Theory: "cluster" });
    assert.deepEqual(
      placed?.machines.map((item) => [item.name, item.environment]),
      [
        ["Mac", false],
        ["Cluster", true],
      ],
    );

    mac.channel.send("@Lead @Theory plan this");
    await mac.channel.settled();
    assert.deepEqual(ran, ["Lead"]);
    assert.deepEqual(
      mac.channel.history().map((line) => `${line.from}>${line.to}`),
      ["user>Lead", "user>Theory", "Lead>user"],
    );
    assert.match(prompts[0], /Still working on this request: Theory/);
    mac.sync.nudge();

    // The line travels to the other machine, which sees the same placement and so would run Theory.
    await until(() => cluster.channel.history().some((line) => line.to === "Theory"));
    await until(() => cluster.sync.runsHere("Theory") && !mac.sync.runsHere("Theory"));
    assert.equal(cluster.sync.runsHere("Lead"), false);

    // Back home: this machine runs Theory again.
    await mac.sync.place("Theory", null);
    assert.equal(mac.sync.runsHere("Theory"), true);
  } finally {
    await mac.sync.stop();
    await cluster.sync.stop();
  }
});

test("placement follows the platform: a patch from elsewhere reaches the core, and a restart keeps it", async () => {
  const fake = startFakeProjects();
  fake.addMachine("mac", "Mac", false);
  fake.addMachine("cluster", "Cluster", true);
  const { id } = await fake.remote.createSyncProject("demo");
  await fake.remote.patchSyncProject(id, { home: "mac" });
  const seen: Array<string | undefined> = [];
  const mac = await machine(fake, undefined, undefined, "mac");
  try {
    await follow(mac, id);
    await until(() => mac.sync.placement()?.home === "mac");
    assert.equal(mac.sync.runsHere("Theory"), true);
    // The site (or another machine) places Theory; the next poll notices the new `rev`.
    await fake.remote.patchSyncProject(id, { placements: { Theory: "cluster" } });
    await until(() => !mac.sync.runsHere("Theory"));
    seen.push(mac.sync.placement()?.placements.Theory);
    await mac.sync.stop();

    // A core that starts offline reads the cached placement.
    fake.server.offline = true;
    const again = await machine(fake, undefined, mac.root, "mac");
    assert.equal(again.sync.runsHere("Theory"), false);
    await again.sync.stop();
    assert.deepEqual(seen, ["cluster"]);
  } finally {
    await mac.sync.stop();
  }
});

test("a placement the platform refuses is an error and changes nothing", async () => {
  const fake = startFakeProjects();
  fake.addMachine("mac", "Mac", false);
  const { id } = await fake.remote.createSyncProject("demo");
  const mac = await machine(fake, undefined, undefined, "mac");
  try {
    await follow(mac, id);
    await assert.rejects(mac.sync.place("Theory", "mac"), /environment/);
    assert.equal(mac.sync.runsHere("Theory"), true);
  } finally {
    await mac.sync.stop();
  }
});

test("a line to an agent placed on another machine runs there once, and its report runs the lead here once", async () => {
  const fake = startFakeProjects();
  fake.addMachine("mac", "Mac", false);
  fake.addMachine("cluster", "Cluster", true);
  const { id } = await fake.remote.createSyncProject("demo");
  await fake.remote.patchSyncProject(id, { home: "mac", placements: { Theory: "cluster" } });
  const ran: string[] = [];
  // The lead delegates once. Its second turn, on the report, only wraps up.
  let delegated = false;
  const mac = await machine(fake, undefined, undefined, "mac", async (turn) => {
    ran.push(`${turn.member.name}@mac`);
    if (turn.member.name !== "Lead") return "unexpected";
    if (delegated) return "Done, thanks.";
    delegated = true;
    return "@Theory run the sweep";
  });
  const cluster = await machine(fake, undefined, undefined, "cluster", async (turn) => {
    ran.push(`${turn.member.name}@cluster`);
    return "sweep finished";
  });
  try {
    await follow(mac, id);
    await follow(cluster, id);
    mac.channel.send("@Lead go");
    await until(() => ran.filter((turn) => turn === "Lead@mac").length === 2);
    // Give a duplicate run time to show up.
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.deepEqual(ran, ["Lead@mac", "Theory@cluster", "Lead@mac"]);

    // The hop count travelled with the lines: the lead's delegation was hop 1, the report hop 2.
    const hops = mac.channel
      .history()
      .filter((line) => line.hops)
      .map((line) => `${line.from}>${line.to}:${line.hops}`);
    assert.deepEqual(hops, ["Lead>Theory:1", "Theory>Lead:2"]);

    // Restarts run nothing again, on either side.
    await mac.sync.stop();
    await cluster.sync.stop();
    const again = [
      await machine(fake, undefined, mac.root, "mac", async (turn) => {
        ran.push(`${turn.member.name}@mac`);
        return "again";
      }),
      await machine(fake, undefined, cluster.root, "cluster", async (turn) => {
        ran.push(`${turn.member.name}@cluster`);
        return "again";
      }),
    ];
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert.equal(ran.length, 3);
    for (const side of again) await side.sync.stop();
  } finally {
    await mac.sync.stop();
    await cluster.sync.stop();
  }
});

test("adding an environment needs sync and a git remote, and refusals say what to do", async () => {
  const fake = startFakeProjects();
  const { id } = await fake.remote.createSyncProject("demo");
  const a = await machine(fake);
  const joined: unknown[] = [];
  const environment = { id: "cluster", name: "Cluster" };
  const account = (error?: ApiError) => ({
    server: "http://fake",
    remote: {
      createProject: async (envId: string, body: unknown) => {
        if (error) throw error;
        joined.push([envId, body]);
        return { project: { path: "/x", name: "demo", open: false, runningAgents: 0 } };
      },
    },
  });
  try {
    await assert.rejects(joinEnvironment(a.root, account(), environment, "https://x/y.git"), /sync on first/);
    await follow(a, id);
    await assert.rejects(joinEnvironment(a.root, account(), environment, undefined), /git remote add/);
    await assert.rejects(joinEnvironment(a.root, account(), environment, "/local/path"), /https or ssh/);
    await assert.rejects(
      joinEnvironment(
        a.root,
        account(new ApiError(409, "worker_too_old", "old")),
        environment,
        "git@host:a/b.git",
      ),
      /Cluster runs an older Lilac.*lilac update/,
    );
    await assert.rejects(
      joinEnvironment(
        a.root,
        account(new ApiError(409, "environment_offline", "off")),
        environment,
        "git@host:a/b.git",
      ),
      /Cluster is offline/,
    );
    await joinEnvironment(a.root, account(), environment, "git@host:a/b.git");
    await joinEnvironment(a.root, account(), environment, "https://me:secret@host/a/b.git");
    assert.deepEqual((joined[1] as [string, { gitUrl: string }])[1].gitUrl, "https://host/a/b.git");
    joined.pop();
    assert.deepEqual(joined, [
      ["cluster", { name: path.basename(a.root), gitUrl: "git@host:a/b.git", projectId: id }],
    ]);
  } finally {
    await a.sync.stop();
    await rm(a.root, { recursive: true, force: true });
  }
});
