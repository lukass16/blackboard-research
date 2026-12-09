import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { analyzeContext } from "../agents/analysis.js";
import { appendMemory, loadMemory, readMemory } from "../memory/store.js";
import { Trace } from "../trace.js";
import {
  DREAM_INTERVAL_MS,
  dueForDream,
  FULL_FRACTION,
  FULL_GAP_MS,
  readDreams,
  restoreDream,
  runDream,
  splitDream,
} from "./dream.js";
import { Channel, type ChannelTurn } from "./engine.js";
import { rosterFromConfig } from "./roster.js";

// A channel whose agents are scripted: `run` is the harness, so no model and no key.
async function setup(root: string, reply: (turn: ChannelTurn) => string) {
  const prompts: string[] = [];
  const channel = new Channel({
    roster: rosterFromConfig({}),
    trace: new Trace(),
    readSummary: async () => "gamma is 0.2",
    readMemory: (agent) => loadMemory(root, agent),
    cwd: async () => root,
    run: async (turn) => {
      prompts.push(turn.prompt);
      return reply(turn);
    },
    emit: () => {},
  });
  channel.send("hello there");
  await channel.settled();
  return { channel, prompts };
}

test("analysis counts what the session was given and the conversation by speaker", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "lilac-dream-"));
  try {
    const { channel } = await setup(root, () => "hi back");
    const analysis = analyzeContext({
      agent: "Lead",
      harness: "claude-code",
      sent: channel.contextOf("Lead"),
      assigned: [],
      available: [{ name: "graph", description: "Edit graphs" }],
      busy: false,
    });
    assert.equal(analysis.live, true);
    const ids = analysis.categories.map((category) => category.id);
    assert.ok(ids.includes("summary") && ids.includes("conversation") && ids.includes("skill-index"));
    const total = analysis.categories.reduce((sum, category) => sum + category.share, 0);
    assert.ok(Math.abs(total - 1) < 1e-9);
    assert.deepEqual(
      analysis.categories.find((c) => c.id === "conversation")?.items?.map((item) => item.label),
      ["user", "Lead (own replies)"],
    );
    assert.equal(analysis.skills[0]?.kind, "available");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("an agent with no session has only its skill index in context", () => {
  const analysis = analyzeContext({
    agent: "Lead",
    harness: "codex",
    sent: {
      live: false,
      profile: "x",
      rules: "",
      style: "",
      summary: "",
      tasks: "",
      memory: "",
      notepad: "",
      threadNotes: "",
      messages: [],
    },
    assigned: [],
    available: [{ name: "graph", description: "Edit graphs" }],
    busy: false,
  });
  assert.deepEqual(
    analysis.categories.map((category) => category.id),
    ["skill-index"],
  );
});

test("a dream backs up first, saves the memory, and starts the next session from it", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "lilac-dream-"));
  try {
    const memory = "- gamma is 0.2 (verified)\n- Theory owns the bound";
    const { channel, prompts } = await setup(root, (turn) =>
      turn.prompt.startsWith("Dream") ? memory : "ok",
    );
    const dropped: string[] = [];
    const result = await runDream("Lead", {
      root,
      channel,
      ask: async (agent, prompt) => {
        assert.equal(channel.busy(agent), true, "the lane is held while dreaming");
        return memory + (prompt.length > 0 ? "" : "x");
      },
      drop: async (agent) => void dropped.push(agent),
      now: () => Date.UTC(2026, 0, 2),
    });
    assert.equal(result.status, "dreamed");
    assert.deepEqual(dropped, ["Lead"]);
    assert.equal(channel.busy("Lead"), false);
    assert.equal((await readMemory(root, "Lead")).trim(), memory);

    const record = (await readDreams(root)).Lead;
    assert.ok(record);
    const files = await readdir(path.join(root, record.backup));
    assert.deepEqual(files.sort(), ["context.json", "memory-after.md", "memory-before.md", "transcript.md"]);
    assert.match(await readFile(path.join(root, record.backup, "transcript.md"), "utf8"), /hello there/);

    // The old conversation is gone from context; memory is in the next intro.
    channel.send("what next?");
    await channel.settled();
    const next = prompts.at(-1) ?? "";
    assert.match(next, /Your memory/);
    assert.match(next, /Theory owns the bound/);
    assert.equal(next.includes("hello there"), false);
    assert.match(next, /what next\?/);

    // Restoring puts the previous (empty) memory back.
    await restoreDream(root, "Lead", record.backup);
    assert.equal(await readMemory(root, "Lead"), "");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a dream is skipped, and nothing changes, when busy, empty, or without context", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "lilac-dream-"));
  try {
    const { channel } = await setup(root, () => "ok");
    const drop = async () => {
      throw new Error("must not drop");
    };
    const hold = channel.holdForDream("Lead");
    assert.deepEqual(await runDream("Lead", { root, channel, ask: async () => "", drop }), {
      status: "skipped",
      reason: "busy",
    });
    hold?.();
    assert.deepEqual(await runDream("Lead", { root, channel, ask: async () => "  ", drop }), {
      status: "skipped",
      reason: "empty reply",
    });
    assert.deepEqual(await runDream("Theory", { root, channel, ask: async () => "never", drop }), {
      status: "skipped",
      reason: "no context",
    });
    assert.equal(await readMemory(root, "Lead"), "");
    assert.deepEqual(await readDreams(root), {});
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a dream is skipped while the user has not been answered", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "lilac-dream-"));
  try {
    const { channel } = await setup(root, () => "\u200b");
    assert.equal(channel.userRequestOpen(), true);
    const drop = async () => {
      throw new Error("must not drop");
    };
    assert.deepEqual(await runDream("Lead", { root, channel, ask: async () => "never", drop }), {
      status: "skipped",
      reason: "request",
    });
    assert.equal(await readMemory(root, "Lead"), "");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("an agent is due once a day, or early when idle, 70% full, and 2 hours past its last dream", () => {
  const now = 10 * DREAM_INTERVAL_MS;
  const record = (at: number) => ({ at, backup: "", beforeTokens: 0, afterTokens: 0 });
  const state = { A: record(now - 1000), B: record(now - DREAM_INTERVAL_MS), D: record(now - FULL_GAP_MS) };
  assert.deepEqual(dueForDream(["A", "B", "C"], state, now), [
    { name: "B", reason: "daily" },
    { name: "C", reason: "daily" },
  ]);
  // Full alone is not enough: A dreamed a second ago, D two hours ago.
  const full = () => FULL_FRACTION;
  assert.deepEqual(dueForDream(["A", "D"], state, now, full), [{ name: "D", reason: "full" }]);
  assert.deepEqual(
    dueForDream(["D"], state, now, () => FULL_FRACTION - 0.01),
    [],
  );
});

test("a reply with both headings sets memory and notepad; without them it is memory only", () => {
  assert.deepEqual(splitDream("## Memory\n- gamma is 0.2\n\n## Notepad\nrerun the fit"), {
    memory: "- gamma is 0.2",
    notepad: "rerun the fit",
  });
  assert.deepEqual(splitDream("- only memory, no headings"), { memory: "- only memory, no headings" });
  assert.deepEqual(splitDream("## Memory\nkept"), { memory: "kept", notepad: undefined });
});

test("a dream tidies the notepad and archives the notes of closed threads, with a fake clock", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "lilac-dream-"));
  try {
    const { channel } = await setup(root, () => "ok");
    // One closed thread with a note, one still open with a note.
    channel.send("thread: old\n@Numerics\nstart");
    await channel.settled();
    channel.send("thread-done: done", [], "old");
    channel.send("thread: live\n@Lead\nstart");
    await channel.settled();
    await appendMemory(root, { agent: "Lead", scope: "notepad" }, "stale plan");
    await appendMemory(root, { agent: "Lead", scope: "thread", name: "old" }, "closed-thread note");
    await appendMemory(root, { agent: "Lead", scope: "thread", name: "live" }, "live-thread note");

    const prompts: string[] = [];
    const result = await runDream(
      "Lead",
      {
        root,
        channel,
        ask: async (_agent, prompt) => {
          prompts.push(prompt);
          return "## Memory\n- gamma is 0.2 (verified)\n\n## Notepad\n- fit again tomorrow";
        },
        drop: async () => {},
        now: () => Date.UTC(2026, 0, 2),
      },
      "full",
    );
    assert.equal(result.status, "dreamed");
    assert.match(prompts[0] ?? "", /stale plan/);
    assert.match(prompts[0] ?? "", /closed thread old:\n\nclosed-thread note/);
    assert.doesNotMatch(prompts[0] ?? "", /live-thread note/);

    assert.equal((await readMemory(root, "Lead", "notepad")).trim(), "- fit again tomorrow");
    assert.equal(await readMemory(root, "Lead", "thread", "old"), "");
    assert.equal((await readMemory(root, "Lead", "thread", "live")).trim(), "live-thread note");
    const record = (await readDreams(root)).Lead;
    assert.equal(record?.reason, "full");
    const backup = path.join(root, record?.backup ?? "");
    assert.match(await readFile(path.join(backup, "threads", "thread-old.md"), "utf8"), /closed-thread note/);

    // Restore brings the old notepad back.
    await restoreDream(root, "Lead", record?.backup ?? "");
    assert.equal((await readMemory(root, "Lead", "notepad")).trim(), "stale plan");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
