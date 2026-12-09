import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Channel, renderPrompt } from "../channel/engine.js";
import { rosterFromConfig } from "../channel/roster.js";
import { writeProfile } from "../profiles/store.js";
import { Trace } from "../trace.js";
import { STE_OFF, STE_REMINDER, steEnabled, stePromptBlock, steRulesFor } from "./rules.js";

test("STE is on for a coordinator until the profile says otherwise", () => {
  assert.equal(steEnabled({}, true), true);
  assert.equal(steEnabled({}, false), false);
  assert.equal(steEnabled({ ste: false }, true), false);
  assert.equal(steEnabled({ ste: true }, false), true);
});

test("a change sends the full text, and a steady on-state sends the reminder", () => {
  const on = { text: "Put one topic in each sentence.", remind: true };
  assert.equal(stePromptBlock(undefined, on, true), on.text);
  assert.equal(stePromptBlock(on.text, on, false), STE_REMINDER);
  const off = { text: STE_OFF, remind: false };
  assert.match(stePromptBlock(on.text, off, false), /updated[\s\S]*is off/);
  assert.equal(stePromptBlock(STE_OFF, off, false), "");
  assert.equal(stePromptBlock(undefined, { text: "", remind: false }, true), "");
});

test("STE sits before the still-working line and does not replace it", () => {
  const roster = rosterFromConfig({});
  const lead = roster[0];
  if (!lead) throw new Error("no lead");
  const text = renderPrompt(lead, roster, [], {
    first: true,
    rules: "Keep the bound in NOTES.md.",
    ste: "Put one topic in each sentence.",
    working: ["Theory"],
  });
  assert.match(text, /scarcest resource/);
  assert.match(text, /Keep the bound in NOTES.md\./);
  assert.match(text, /Put one topic in each sentence\./);
  assert.match(text, /Still working on this request: Theory/);
  assert.ok(text.indexOf("Put one topic") < text.indexOf("Still working"));
});

test("the coordinator starts in STE, and the switch or an edit reaches the next turn", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "lilac-ste-"));
  const prompts: string[] = [];
  const channel = new Channel({
    roster: rosterFromConfig({}),
    trace: new Trace(),
    readSummary: async () => "",
    readRules: async () => "Keep the bound in NOTES.md.",
    cwd: async () => root,
    run: async (turn) => {
      prompts.push(`${turn.member.name}\n${turn.prompt}`);
      return "ok";
    },
    emit: () => {},
    steRules: (member) => steRulesFor(root, member),
  });
  try {
    channel.send("go");
    await channel.settled();
    const lead = prompts.find((prompt) => prompt.startsWith("Lead\n")) ?? "";
    assert.match(lead, /Put one topic in each sentence/);
    assert.match(lead, /scarcest resource/);
    assert.equal(
      prompts.some((prompt) => prompt.startsWith("Theory\n")),
      false,
    );

    const skill = path.join(root, ".lilac", "skills", "asd-ste100");
    await mkdir(skill, { recursive: true });
    await writeFile(
      path.join(skill, "SKILL.md"),
      "---\nname: asd-ste100\ndescription: Edited.\n---\n\nUse the lab noun for the result.\n",
    );
    channel.send("edited");
    await channel.settled();
    const edited = prompts.filter((prompt) => prompt.startsWith("Lead\n")).at(-1) ?? "";
    assert.match(edited, /ASD-STE100 \(updated/);
    assert.match(edited, /Use the lab noun for the result/);

    channel.send("steady");
    await channel.settled();
    const steady = prompts.filter((prompt) => prompt.startsWith("Lead\n")).at(-1) ?? "";
    assert.match(steady, /ASD-STE100 reminder/);
    assert.doesNotMatch(steady, /Use the lab noun/);

    await writeProfile(root, "Lead", { traits: [], skills: [], body: "", ste: false });
    channel.send("off");
    await channel.settled();
    const off = prompts.filter((prompt) => prompt.startsWith("Lead\n")).at(-1) ?? "";
    assert.match(off, /is off for your messages/);
    assert.doesNotMatch(off, /Use the lab noun/);

    channel.send("quiet");
    await channel.settled();
    const quiet = prompts.filter((prompt) => prompt.startsWith("Lead\n")).at(-1) ?? "";
    assert.doesNotMatch(quiet, /ASD-STE100/);

    channel.send("@Theory check");
    await channel.settled();
    const theory = prompts.find((prompt) => prompt.startsWith("Theory\n")) ?? "";
    assert.doesNotMatch(theory, /ASD-STE100/);
    await writeProfile(root, "Theory", { traits: [], skills: [], body: "", ste: true });
    channel.send("@Theory again");
    await channel.settled();
    const opted = prompts.filter((prompt) => prompt.startsWith("Theory\n")).at(-1) ?? "";
    assert.match(opted, /Use the lab noun for the result/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
