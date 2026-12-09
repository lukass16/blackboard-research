import assert from "node:assert/strict";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { parse } from "smol-toml";
import { memberSpec } from "../agents/member-spec.js";
import type { ProjectConfig } from "../project.js";
import {
  AGENT_SOFT_LIMIT_MESSAGE,
  agentLimitNote,
  type ChannelMessage,
  type RosterMember,
  unusedAgentColor,
} from "../protocol.js";
import { branches, ensureRootCommit, openRepo } from "../research/git.js";
import { Trace } from "../trace.js";
import {
  applyAgentCreate,
  applyAgentEdit,
  applyAgentRemove,
  renameChannelMessages,
  renameMentions,
  saveAgentCreate,
  saveAgentRemove,
  writeRosterToml,
} from "./edit-agent.js";
import { Channel, type ChannelTurn } from "./engine.js";
import { rosterFromConfig } from "./roster.js";
import { ensureAgentWorktree, renameAgentCheckout } from "./worktrees.js";

const lead: RosterMember = {
  name: "Lead",
  role: "Coordinator",
  harness: "claude-code",
  color: "#e6e6e6",
  coordinator: true,
};
const theory: RosterMember = {
  name: "Theory",
  role: "Theory",
  harness: "codex",
  color: "#8eb4d4",
  coordinator: false,
};

test("a roster name must be one mention, unique, and an effort the harness accepts", () => {
  assert.throws(
    () => rosterFromConfig({ agent: [{ name: "Theory two", harness: "codex", coordinator: true }] }),
    /mention/,
  );
  assert.throws(
    () => rosterFromConfig({ agent: [{ name: "Theory.", harness: "codex", coordinator: true }] }),
    /mention/,
  );
  assert.throws(
    () =>
      rosterFromConfig({
        agent: [
          { name: "Lead", harness: "claude-code", coordinator: true },
          { name: "lead", harness: "codex" },
        ],
      }),
    /duplicated/,
  );
  assert.throws(
    () =>
      rosterFromConfig({ agent: [{ name: "Numerics", harness: "codex", effort: "max", coordinator: true }] }),
    /effort must be low, medium, high, xhigh/,
  );
  const roster = rosterFromConfig({
    agent: [
      {
        name: "Numerics",
        harness: "opencode",
        provider: "openrouter",
        model: "qwen/qwen3-coder",
        effort: "low",
        coordinator: true,
      },
    ],
  });
  assert.deepEqual(
    roster.map((member) => [member.name, member.harness, member.provider, member.model, member.effort]),
    [["Numerics", "opencode", "openrouter", "qwen/qwen3-coder", "low"]],
  );
});

test("an edit keeps the coordinator and refuses a second copy of a name", () => {
  const next = applyAgentEdit([lead, theory], "Theory", {
    name: "Proofs",
    harness: "opencode",
    provider: "openrouter",
    model: "qwen/qwen3-coder",
    effort: "low",
    color: "#9cbe9a",
  });
  assert.deepEqual(
    next.map((member) => [member.name, member.harness, member.model, member.coordinator]),
    [
      ["Lead", "claude-code", undefined, true],
      ["Proofs", "opencode", "qwen/qwen3-coder", false],
    ],
  );
  assert.throws(
    () => applyAgentEdit([lead, theory], "Theory", { name: "Lead", harness: "codex" }),
    /duplicated/,
  );
});

test("writing the roster replaces agent tables and leaves the launch table", () => {
  const toml = writeRosterToml(
    '# keep\n\n[agents.claude]\ncommand = "claude-agent-acp"\n\n[[agent]]\nname = "Old"\nharness = "codex"\ncoordinator = true\n',
    [lead, { ...theory, model: "gpt-5.5", provider: "openai", effort: "high" }],
  );
  assert.match(toml, /\[agents\.claude\]/);
  assert.match(toml, /command = "claude-agent-acp"/);
  assert.equal(toml.includes("Old"), false);
  const config = parse(toml) as ProjectConfig;
  assert.deepEqual(
    rosterFromConfig(config).map((member) => [member.name, member.model, member.effort]),
    [
      ["Lead", undefined, undefined],
      ["Theory", "gpt-5.5", "high"],
    ],
  );
});

test("a rename rewrites line-start mentions and leaves a mid-line @ alone", () => {
  assert.equal(
    renameMentions("@Theory, check\nstill @Theory", "Theory", "Proofs"),
    "@Proofs, check\nstill @Theory",
  );
  const messages: ChannelMessage[] = [
    { id: "1", from: "user", to: "Theory", kind: "say", text: "@Theory check", time: 1 },
    { id: "2", from: "Theory", to: "Lead", kind: "report", text: "done", time: 2 },
  ];
  assert.deepEqual(
    renameChannelMessages(messages, "Theory", "Proofs").map((message) => [
      message.from,
      message.to,
      message.text,
    ]),
    [
      ["user", "Proofs", "@Proofs check"],
      ["Proofs", "Lead", "done"],
    ],
  );
});

test("after a rename, @Proofs routes and the old name does not", async () => {
  const prompts: string[] = [];
  const channel = new Channel({
    roster: [lead, theory],
    trace: new Trace(),
    readSummary: async () => "",
    cwd: async () => "/project",
    run: async (turn: ChannelTurn) => {
      prompts.push(turn.member.name);
      return "ok";
    },
    emit: () => {},
    now: () => 0,
  });
  channel.send("@Theory check");
  await channel.settled();
  channel.retarget("Theory", { ...theory, name: "Proofs" }, false);
  assert.equal(channel.history()[0]?.to, "Proofs");
  channel.send("@Proofs again");
  await channel.settled();
  assert.deepEqual(prompts, ["Theory", "Proofs"]);
});

test("renaming a worker moves its branch and checkout", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-rename-"));
  try {
    const repo = await openRepo(dir);
    await writeFile(path.join(dir, "NOTES.md"), "notes\n");
    await ensureRootCommit(repo, "init");
    await ensureAgentWorktree(repo, "Theory");
    await renameAgentCheckout(repo, "Theory", "Proofs");
    const after = await ensureAgentWorktree(repo, "Proofs");
    assert.equal(after.endsWith(`${path.sep}agents${path.sep}proofs`), true);
    assert.equal(await readFile(path.join(after, "NOTES.md"), "utf8"), "notes\n");
    const names = await branches(repo);
    assert.equal(names.includes("agent/proofs"), true);
    assert.equal(names.includes("agent/theory"), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("an OpenRouter model on OpenCode is the launch config, and the key is not in it", () => {
  const spec = memberSpec(
    {
      name: "Numerics",
      role: "Numerics",
      harness: "opencode",
      provider: "openrouter",
      model: "qwen/qwen3-coder",
      effort: "low",
      color: "#9cbe9a",
      coordinator: false,
    },
    { opencode: { command: "opencode", args: ["acp"], env: { PYTHONDONTWRITEBYTECODE: "1" } } },
  );
  assert.equal(spec.command, "opencode");
  assert.deepEqual(spec.args, ["acp"]);
  const config = JSON.parse(spec.env?.OPENCODE_CONFIG_CONTENT ?? "");
  assert.equal(config.model, "openrouter/qwen/qwen3-coder");
  assert.equal(config.provider.openrouter.models["qwen/qwen3-coder"].options.reasoning.effort, "low");
  assert.equal(spec.env?.PYTHONDONTWRITEBYTECODE, "1");
  assert.equal(JSON.stringify(config).includes("sk-"), false);
});

test("a member with no model still launches from the shared agent table", () => {
  const spec = memberSpec(theory, { codex: { provider: "openai", model: "gpt-5.5" } });
  assert.equal(JSON.parse(spec.env?.CODEX_CONFIG ?? "").model, "gpt-5.5");
});

test("creating an agent checks the name, picks a free color, and leaves the worktree for first use", async () => {
  assert.throws(() => applyAgentCreate([lead], { name: "New Agent", harness: "codex" }), /mention/);
  assert.throws(() => applyAgentCreate([lead], { name: "Lead", harness: "codex" }), /duplicated/);
  const drafted = applyAgentCreate([lead, theory], {
    name: "Scribe",
    role: "Writes the note",
    harness: "opencode",
    provider: "openrouter",
    model: "qwen/qwen3-coder",
    effort: "low",
  });
  const scribe = drafted.find((member) => member.name === "Scribe");
  assert.equal(scribe?.role, "Writes the note");
  assert.equal(scribe?.coordinator, false);
  assert.equal(scribe?.color, "#9cbe9a");
  const plain = applyAgentCreate([lead], { name: "Scribe", harness: "codex" });
  assert.equal(plain.find((member) => member.name === "Scribe")?.role, "Scribe");
  assert.equal(plain.find((member) => member.name === "Scribe")?.color, unusedAgentColor([lead.color]));
  // Past the palette each new agent still gets its own color.
  const palette = ["#e6e6e6", "#8eb4d4", "#9cbe9a", "#d4a58a", "#c4b0d4", "#d4c48a", "#8ad4c4"];
  const extra = [unusedAgentColor(palette)];
  extra.push(unusedAgentColor([...palette, ...extra]));
  assert.match(extra[0], /^#[0-9a-f]{6}$/);
  assert.equal(new Set([...palette, ...extra]).size, palette.length + 2);

  const dir = await mkdtemp(path.join(tmpdir(), "lilac-create-"));
  try {
    const repo = await openRepo(dir);
    await writeFile(path.join(dir, "NOTES.md"), "notes\n");
    await ensureRootCommit(repo, "init");
    const channel = new Channel({
      roster: [lead, theory],
      trace: new Trace(),
      readSummary: async () => "",
      cwd: async () => dir,
      run: async () => "ok",
      emit: () => {},
      now: () => 0,
    });
    const project = { root: dir, config: {} as ProjectConfig };
    const next = await saveAgentCreate({
      project,
      channel,
      draft: { name: "Scribe", role: "Writes the note", harness: "opencode" },
    });
    assert.equal(
      next.some((member) => member.name === "Scribe"),
      true,
    );
    const toml = await readFile(path.join(dir, "lilac.toml"), "utf8");
    assert.match(toml, /name = "Scribe"/);
    assert.match(toml, /role = "Writes the note"/);
    assert.equal((await branches(repo)).includes("agent/scribe"), false);
    await assert.rejects(access(path.join(dir, ".lilac", "worktrees", "agents", "scribe")));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("six agents is guidance, and a seventh is still created", () => {
  assert.equal(agentLimitNote(5), undefined);
  assert.equal(agentLimitNote(6), AGENT_SOFT_LIMIT_MESSAGE);
  const colors = ["#8eb4d4", "#9cbe9a", "#d4a58a", "#c4b0d4", "#d4c48a"];
  const members: RosterMember[] = [
    lead,
    ...colors.map((color, index) => ({
      name: `Worker${index + 1}`,
      role: `Worker${index + 1}`,
      harness: "codex" as const,
      color,
      coordinator: false,
    })),
  ];
  assert.equal(members.length, 6);
  const next = applyAgentCreate(members, { name: "Seventh", harness: "claude-code" });
  assert.equal(next.length, 7);
  assert.equal(
    next.find((member) => member.name === "Seventh")?.color,
    unusedAgentColor(members.map((member) => member.color)),
  );
});

test("the coordinator cannot be removed, and a worker leaves the roster but not the checkout", async () => {
  assert.throws(() => applyAgentRemove([lead, theory], "Lead"), /coordinator/);
  assert.throws(() => applyAgentRemove([lead, theory], "Missing"), /No agent/);
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-remove-"));
  try {
    const repo = await openRepo(dir);
    await writeFile(path.join(dir, "NOTES.md"), "notes\n");
    await ensureRootCommit(repo, "init");
    await ensureAgentWorktree(repo, "Theory");
    const channel = new Channel({
      roster: [lead, theory],
      trace: new Trace(),
      readSummary: async () => "",
      cwd: async () => dir,
      run: async () => "ok",
      emit: () => {},
      now: () => 0,
    });
    const project = { root: dir, config: { agent: [lead, theory] } satisfies ProjectConfig };
    await assert.rejects(
      saveAgentRemove({ project, channel, sessions: { drop: async () => {} }, name: "Lead" }),
      /coordinator/,
    );
    let release: (text: string) => void = () => {};
    let started: () => void = () => {};
    const turnStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    const busy = new Channel({
      roster: [lead, theory],
      trace: new Trace(),
      readSummary: async () => "",
      cwd: async () => dir,
      run: () =>
        new Promise((resolve) => {
          release = resolve;
          started();
        }),
      emit: () => {},
      now: () => 0,
    });
    busy.send("@Theory hold");
    assert.equal(busy.busy("Theory"), true);
    await assert.rejects(
      saveAgentRemove({ project, channel: busy, sessions: { drop: async () => {} }, name: "Theory" }),
      /turn/,
    );
    // The turn reaches its run only after the prompt is built, so wait for it before releasing.
    await turnStarted;
    release("ok");
    await busy.settled();
    const dropped: string[] = [];
    const next = await saveAgentRemove({
      project,
      channel,
      sessions: {
        drop: async (name) => {
          dropped.push(name);
        },
      },
      name: "Theory",
    });
    assert.deepEqual(
      next.map((member) => member.name),
      ["Lead"],
    );
    assert.deepEqual(dropped, ["Theory"]);
    assert.equal((await branches(repo)).includes("agent/theory"), true);
    const toml = await readFile(path.join(dir, "lilac.toml"), "utf8");
    assert.equal(toml.includes("Theory"), false);
    assert.match(toml, /name = "Lead"/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
