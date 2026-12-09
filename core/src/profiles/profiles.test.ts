import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { echoAgent } from "../agents/registry.js";
import { openChannelSessions } from "../channel/run.js";
import { Orchestrator } from "../orchestrator.js";
import { openProject } from "../project.js";
import type { RosterMember } from "../protocol.js";
import { createSkill } from "../skills/library.js";
import { Trace } from "../trace.js";
import { checkGraphReach, graphsFor } from "./graphs.js";
import { applyProfile } from "./inject.js";
import {
  composedProfile,
  formatProfile,
  parseProfile,
  profilePath,
  readProfile,
  writeProfile,
} from "./store.js";
import {
  bindingProfile,
  composeProfile,
  profileReminder,
  TRAITS,
  toggleTraits,
  traitBlock,
} from "./traits.js";

const prompt = (id: string) => TRAITS.find((trait) => trait.id === id)?.prompt ?? "";

test("composed profile follows catalog order, then the custom text", () => {
  const text = composeProfile(["cite", "clear"], "Use the lab names.");
  assert.equal(text, `${prompt("clear")}\n\n${prompt("cite")}\n\nUse the lab names.`);
  assert.equal(composeProfile([], "  "), "");
  assert.equal(composeProfile(["succinct"], ""), prompt("succinct"));
});

test("a trait that conflicts with one already selected is rejected", () => {
  assert.equal(traitBlock(["succinct"], "thorough"), "Thorough conflicts with Succinct.");
  assert.equal(traitBlock(["thorough"], "succinct"), "Succinct conflicts with Thorough.");
  assert.equal(traitBlock(["succinct"], "clear"), undefined);
  assert.equal(traitBlock(["succinct"], "succinct"), undefined);
  assert.throws(() => toggleTraits(["succinct"], "thorough"), /Thorough conflicts with Succinct/);
  assert.deepEqual(toggleTraits(["cite", "clear"], "cite"), ["clear"]);
  assert.deepEqual(toggleTraits(["cite"], "clear"), ["clear", "cite"]);
  assert.throws(() => composeProfile(["succinct", "thorough"], ""), /conflicts/);
});

test("frontmatter round trip keeps traits in catalog order and the body", () => {
  const disk = "---\ntraits:\n  - cite\n  - clear\n---\n\nUse the lab names.\n";
  assert.deepEqual(parseProfile(disk), { traits: ["clear", "cite"], skills: [], body: "Use the lab names." });
  const written = formatProfile({ traits: ["cite", "clear"], skills: [], body: "Use the lab names." });
  assert.equal(written, "---\ntraits:\n  - clear\n  - cite\n---\n\nUse the lab names.\n");
  assert.equal(formatProfile(parseProfile(written)), written);
  assert.deepEqual(parseProfile("---\ntraits: []\n---\n"), { traits: [], skills: [], body: "" });
  assert.throws(() => parseProfile("---\ntraits:\n  - nope\n---\n"), /Unknown trait "nope"/);
});

test("an explicit STE off stays on disk, and a cleared profile is still removed", async () => {
  const disk = "---\ntraits: []\nste: false\n---\n";
  assert.deepEqual(parseProfile(disk), { traits: [], skills: [], body: "", ste: false });
  assert.equal(formatProfile({ traits: [], skills: [], body: "", ste: false }), disk);
  assert.throws(() => parseProfile("---\nste: nope\n---\n"), /ste must be true or false/);
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-profile-ste-"));
  try {
    await writeProfile(dir, "Lead", { traits: [], skills: [], body: "", ste: false });
    assert.equal(await readFile(profilePath(dir, "Lead"), "utf8"), disk);
    await writeProfile(dir, "Lead", { traits: [], skills: [], body: "" });
    await assert.rejects(readFile(profilePath(dir, "Lead"), "utf8"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("skill refs round trip, and an empty list is left off the file", () => {
  const written = formatProfile({
    traits: ["clear"],
    skills: ["app/lab-notes", "project/plot-guideline"],
    body: "",
  });
  assert.equal(
    written,
    "---\ntraits:\n  - clear\nskills:\n  - app/lab-notes\n  - project/plot-guideline\n---\n",
  );
  assert.deepEqual(parseProfile(written), {
    traits: ["clear"],
    skills: ["app/lab-notes", "project/plot-guideline"],
    body: "",
  });
  assert.equal(formatProfile({ traits: [], skills: [], body: "" }), "---\ntraits: []\n---\n");
  assert.throws(() => parseProfile("---\ntraits: []\nskills:\n  - nope\n---\n"), /project\/<name>/);
});

test("a profile file is created, read back, and removed when cleared", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-profile-"));
  try {
    assert.deepEqual(await readProfile(dir, "Theory"), { traits: [], skills: [], body: "" });
    await writeProfile(dir, "Theory", { traits: ["cite", "clear"], skills: [], body: "Use the lab names." });
    assert.equal(
      await readFile(profilePath(dir, "Theory"), "utf8"),
      "---\ntraits:\n  - clear\n  - cite\n---\n\nUse the lab names.\n",
    );
    await writeProfile(dir, "Theory", { traits: [], skills: [], body: "  " });
    await assert.rejects(readFile(profilePath(dir, "Theory"), "utf8"));
    await assert.rejects(
      () => writeProfile(dir, "../Theory", { traits: [], skills: [], body: "x" }),
      /cannot be a profile file/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("each harness receives the profile in its own slot and keeps the settings already there", () => {
  const claude = applyProfile("claude-code", "Define every term.", {
    meta: { claudeCode: { options: { maxBudgetUsd: 2 } }, systemPrompt: { append: "Be brief." } },
  });
  assert.deepEqual(claude.meta, {
    claudeCode: { options: { maxBudgetUsd: 2 } },
    systemPrompt: { append: `Be brief.\n\n${bindingProfile("Define every term.")}` },
  });
  assert.equal(claude.env, undefined);

  const codex = applyProfile("codex", "Define every term.", {
    meta: { claudeCode: { options: { maxBudgetUsd: 2 } } },
    env: { CODEX_CONFIG: JSON.stringify({ model: "gpt-5.5", developer_instructions: "Stay in the repo." }) },
  });
  assert.deepEqual(codex.meta, { claudeCode: { options: { maxBudgetUsd: 2 } } });
  assert.deepEqual(JSON.parse(codex.env?.CODEX_CONFIG ?? ""), {
    model: "gpt-5.5",
    developer_instructions: `Stay in the repo.\n\n${bindingProfile("Define every term.")}`,
  });

  const opencode = applyProfile("opencode", "Define every term.", {
    env: {
      OPENCODE_CONFIG_CONTENT: JSON.stringify({ model: "openrouter/qwen/qwen3-coder", autoupdate: false }),
    },
  });
  assert.deepEqual(JSON.parse(opencode.env?.OPENCODE_CONFIG_CONTENT ?? ""), {
    model: "openrouter/qwen/qwen3-coder",
    autoupdate: false,
    agent: { build: { prompt: bindingProfile("Define every term.") } },
  });

  const quiet = applyProfile("codex", "  ", {
    meta: { systemPrompt: { append: "Be brief." } },
    env: { CODEX_CONFIG: JSON.stringify({ model: "gpt-5.5" }) },
  });
  assert.deepEqual(quiet, { meta: { systemPrompt: { append: "Be brief." } } });
  assert.throws(
    () => applyProfile("codex", "Define every term.", { env: { CODEX_CONFIG: "not json" } }),
    /CODEX_CONFIG is not JSON/,
  );
});

const lead: RosterMember = {
  name: "Lead",
  role: "Coordinator",
  harness: "claude-code",
  color: "#fff",
  coordinator: true,
};
const theory: RosterMember = {
  name: "Theory",
  role: "Theory",
  harness: "codex",
  color: "#fff",
  coordinator: false,
};
const numerics: RosterMember = {
  name: "Numerics",
  role: "Numerics",
  harness: "opencode",
  color: "#fff",
  coordinator: false,
};

test("a channel session injects the composed profile per harness and still starts when the file is invalid", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-profile-run-"));
  const meta = path.join(dir, "meta.json");
  const envFile = path.join(dir, "env.json");
  const channel = openChannelSessions({
    demo: true,
    trace: new Trace(),
    env: { LILAC_ECHO_META: meta, LILAC_ECHO_CONFIG: envFile },
    projectRoot: dir,
    readRules: async () => "Be brief.",
    mcpServers: () => [],
    onPermission: async () => ({ outcome: "cancelled" }),
  });
  try {
    await writeProfile(dir, "Lead", { traits: ["clear"], skills: [], body: "Use the lab names." });
    await writeProfile(dir, "Theory", { traits: ["cite"], skills: [], body: "" });
    await writeProfile(dir, "Numerics", { traits: ["uncertainty"], skills: [], body: "" });
    await channel.run({ member: lead, prompt: "hello", cwd: dir });
    const claude = JSON.parse(await readFile(meta, "utf8")) as { systemPrompt: { append: string } };
    assert.equal(
      claude.systemPrompt.append,
      `Be brief.\n\n${bindingProfile(`${prompt("clear")}\n\nUse the lab names.`)}`,
    );

    await channel.run({ member: theory, prompt: "hello", cwd: dir });
    const codex = JSON.parse(await readFile(envFile, "utf8")) as { CODEX_CONFIG: string };
    assert.equal(JSON.parse(codex.CODEX_CONFIG).developer_instructions, bindingProfile(prompt("cite")));

    await channel.run({ member: numerics, prompt: "hello", cwd: dir });
    const opencode = JSON.parse(await readFile(envFile, "utf8")) as { OPENCODE_CONFIG_CONTENT: string };
    assert.equal(
      JSON.parse(opencode.OPENCODE_CONFIG_CONTENT).agent.build.prompt,
      bindingProfile(prompt("uncertainty")),
    );

    await writeFile(profilePath(dir, "Reviewer"), "---\ntraits:\n  - nope\n---\n");
    const reply = await channel.run({
      member: {
        name: "Reviewer",
        role: "Reviewer",
        harness: "claude-code",
        color: "#fff",
        coordinator: false,
      },
      prompt: "hello",
      cwd: dir,
    });
    assert.equal(reply, "hello");
    const skipped = JSON.parse(await readFile(meta, "utf8")) as { systemPrompt: { append: string } };
    assert.equal(skipped.systemPrompt.append, "Be brief.");
  } finally {
    await channel.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("a profile saved after the session started is on the next launch, and Show composed is that text", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-profile-next-"));
  const meta = path.join(dir, "meta.json");
  const envFile = path.join(dir, "env.json");
  const sessions = path.join(dir, "sessions");
  const channel = openChannelSessions({
    demo: true,
    trace: new Trace(),
    env: { LILAC_ECHO_META: meta, LILAC_ECHO_CONFIG: envFile, LILAC_ECHO_SESSIONS: sessions },
    projectRoot: dir,
    readRules: async () => "Be brief.",
    mcpServers: () => [],
    onPermission: async () => ({ outcome: "cancelled" }),
  });
  const leadText = composeProfile([], "never use em dashes, instead use en dashes -");
  const theoryText = composeProfile(["cite"], "");
  const numericsText = composeProfile(["uncertainty"], "Name the step.");
  try {
    await channel.run({ member: lead, prompt: "hello", cwd: dir });
    await channel.run({ member: theory, prompt: "hello", cwd: dir });
    await channel.run({ member: numerics, prompt: "hello", cwd: dir });
    assert.equal((await readFile(sessions, "utf8")).trim().split("\n").length, 3);

    await writeProfile(dir, "Lead", {
      traits: [],
      skills: [],
      body: "never use em dashes, instead use en dashes -",
    });
    await writeProfile(dir, "Theory", { traits: ["cite"], skills: [], body: "" });
    await writeProfile(dir, "Numerics", { traits: ["uncertainty"], skills: [], body: "Name the step." });

    await channel.run({ member: lead, prompt: "again", cwd: dir });
    const claude = JSON.parse(await readFile(meta, "utf8")) as { systemPrompt: { append: string } };
    assert.equal(claude.systemPrompt.append, `Be brief.\n\n${bindingProfile(leadText)}`);

    await channel.run({ member: theory, prompt: "again", cwd: dir });
    const codex = JSON.parse(await readFile(envFile, "utf8")) as { CODEX_CONFIG: string };
    assert.equal(JSON.parse(codex.CODEX_CONFIG).developer_instructions, bindingProfile(theoryText));

    await channel.run({ member: numerics, prompt: "again", cwd: dir });
    const opencode = JSON.parse(await readFile(envFile, "utf8")) as { OPENCODE_CONFIG_CONTENT: string };
    assert.equal(
      JSON.parse(opencode.OPENCODE_CONFIG_CONTENT).agent.build.prompt,
      bindingProfile(numericsText),
    );
    assert.equal((await readFile(sessions, "utf8")).trim().split("\n").length, 6);

    await channel.run({ member: lead, prompt: "third", cwd: dir });
    assert.equal((await readFile(sessions, "utf8")).trim().split("\n").length, 6);
  } finally {
    await channel.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("a chat session relaunches when the profile file changes, and keeps going when it does not", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-profile-chat-"));
  const meta = path.join(dir, "meta.json");
  const sessions = path.join(dir, "sessions");
  const args = (echoAgent.args ?? []).map((arg) => JSON.stringify(arg)).join(", ");
  await writeFile(
    path.join(dir, "lilac.toml"),
    `[agents.Lead]
harness = "claude-code"
command = ${JSON.stringify(echoAgent.command)}
args = [${args}]

[agents.Lead.env]
LILAC_ECHO_META = ${JSON.stringify(meta)}
LILAC_ECHO_SESSIONS = ${JSON.stringify(sessions)}
ELECTRON_RUN_AS_NODE = "1"
`,
  );
  const project = await openProject(dir);
  const orchestrator = new Orchestrator(project, new Trace());
  const text = "never use em dashes, instead use en dashes -";
  try {
    await orchestrator.route("@Lead hello");
    assert.equal(JSON.parse(await readFile(meta, "utf8")), null);
    await writeProfile(dir, "Lead", { traits: [], skills: [], body: text });
    await orchestrator.route("@Lead again");
    const sent = JSON.parse(await readFile(meta, "utf8")) as { systemPrompt: { append: string } };
    assert.equal(sent.systemPrompt.append, bindingProfile(composeProfile([], text)));
    assert.equal((await readFile(sessions, "utf8")).trim().split("\n").length, 2);
    await orchestrator.route("@Lead third");
    assert.equal((await readFile(sessions, "utf8")).trim().split("\n").length, 2);
  } finally {
    await orchestrator.close();
    project.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("the profile is framed as binding and repeated as a reminder with every message", async () => {
  assert.match(bindingProfile("Be plain."), /binding[\s\S]*Be plain\.$/);
  assert.equal(bindingProfile("  "), "");
  assert.match(profileReminder("Be plain."), /Be plain\./);
  assert.equal(profileReminder(""), "");

  const dir = await mkdtemp(path.join(tmpdir(), "lilac-profile-remind-"));
  const log = path.join(dir, "prompt.json");
  const channel = openChannelSessions({
    demo: true,
    trace: new Trace(),
    env: { LILAC_ECHO_LOG: log },
    projectRoot: dir,
    mcpServers: () => [],
    onPermission: async () => ({ outcome: "cancelled" }),
  });
  try {
    await writeProfile(dir, "Lead", { traits: ["succinct"], skills: [], body: "" });
    // Both turns carry it, not only the one that started the session.
    for (const turn of ["first", "second"]) {
      await channel.run({ member: lead, prompt: turn, cwd: dir });
      assert.ok((await readFile(log, "utf8")).includes(prompt("succinct")), turn);
    }
  } finally {
    await channel.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("an assigned skill joins that agent's profile, and the next turn starts a new process", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-profile-skill-"));
  const meta = path.join(dir, "meta.json");
  const sessions = path.join(dir, "sessions");
  const channel = openChannelSessions({
    demo: true,
    trace: new Trace(),
    env: { LILAC_ECHO_META: meta, LILAC_ECHO_SESSIONS: sessions },
    projectRoot: dir,
    readRules: async () => "Be brief.",
    mcpServers: () => [],
    onPermission: async () => ({ outcome: "cancelled" }),
  });
  try {
    await channel.run({ member: lead, prompt: "hello", cwd: dir });
    const quiet = JSON.parse(await readFile(meta, "utf8")) as { systemPrompt: { append: string } };
    assert.equal(quiet.systemPrompt.append, "Be brief.");
    assert.equal((await readFile(sessions, "utf8")).trim().split("\n").length, 1);

    await createSkill(dir, {
      name: "lab-notes",
      description: "How to write notes.",
      body: "Use one sentence.",
      scope: "project",
    });
    await writeProfile(dir, "Lead", { traits: [], skills: ["project/lab-notes"], body: "" });
    await channel.run({ member: lead, prompt: "again", cwd: dir });
    const claude = JSON.parse(await readFile(meta, "utf8")) as { systemPrompt: { append: string } };
    assert.match(claude.systemPrompt.append, /Be brief/);
    assert.match(claude.systemPrompt.append, /Skill lab-notes\. How to write notes\./);
    assert.match(claude.systemPrompt.append, /Use one sentence\./);
    assert.equal((await readFile(sessions, "utf8")).trim().split("\n").length, 2);

    // Another member with no skills still gets only the shared rules.
    await channel.run({ member: theory, prompt: "hello", cwd: dir });
    const other = JSON.parse(await readFile(meta, "utf8")) as { systemPrompt: { append: string } };
    assert.equal(other.systemPrompt.append, "Be brief.");
  } finally {
    await channel.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("assigned graphs round-trip and reach only the agent that names them", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-profile-"));
  try {
    await writeProfile(dir, "Reader", {
      traits: [],
      skills: [],
      graphs: ["reading", "reading", "ml"],
      body: "",
    });
    assert.deepEqual((await readProfile(dir, "Reader")).graphs, ["reading", "ml"]);
    const reader = await composedProfile(dir, "Reader");
    assert.match(reader, /`reading`: read with `map_graph`; write with `add_to_graph`/);
    assert.match(reader, /`ml`: read with/);
    assert.equal(await composedProfile(dir, "Other"), "");
    await writeProfile(dir, "Reader", { traits: [], skills: [], graphs: ["personal:me"], body: "" });
    assert.match(await composedProfile(dir, "Reader"), /`me`: read with/);
    await assert.rejects(
      () => writeProfile(dir, "Reader", { traits: [], skills: [], graphs: ["../x"], body: "" }),
      /not a path/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("an agent reaches the graphs on its profile and the library, and any other graph is refused", () => {
  const reach = graphsFor(["theory", "personal:notes", "theory"]);
  assert.deepEqual(reach, ["theory", "personal:notes", "library"]);
  assert.equal(checkGraphReach("theory", reach), "theory");
  assert.equal(checkGraphReach("library", graphsFor([])), "library");
  assert.throws(
    () => checkGraphReach("secret", reach),
    /secret is not one of your graphs\. You may use: theory, personal:notes, library\./,
  );
  assert.throws(() => checkGraphReach("../secret", reach), /must be a graph name, not a path/);
});
