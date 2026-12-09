import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { builtinProviders } from "../context/providers.js";
import { ensureRules, RULES_FILE, readRules } from "./rules.js";

test("ensureRules copies the template once and readRules returns the body without frontmatter", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-rules-"));
  try {
    await ensureRules(dir);
    const disk = await readFile(path.join(dir, RULES_FILE), "utf8");
    assert.match(disk, /^---\nname: lilac-channel-rules/);
    assert.match(disk, /delta or silence/i);
    const body = await readRules(dir);
    assert.match(body ?? "", /^# Lilac channel/);
    assert.doesNotMatch(body ?? "", /^---/);

    await writeFile(path.join(dir, RULES_FILE), "# Custom rules\n");
    await ensureRules(dir);
    assert.equal(await readFile(path.join(dir, RULES_FILE), "utf8"), "# Custom rules\n");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the rules provider injects readRules at session start", async () => {
  const rules = builtinProviders({
    readRules: async () => "Channel: @coordinator only for workers.",
    guidance: "tool guidance",
    readMap: async () => "",
    loadSkills: async () => [],
    mapFile: "/tmp/map.md",
    readSummary: async () => "",
    readLinks: async () => [],
  }).find((provider) => provider.name === "rules");
  const item = await rules?.provide("echo", 1000);
  assert.equal(item?.text, "Channel: @coordinator only for workers.");
});

test("an older lilac copy of the rules is upgraded, and kept beside it", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-rules-"));
  try {
    const old =
      "---\nname: lilac-channel-rules\nmetadata:\n  author: lilac\n---\n\n# Lilac channel\nold routing\n";
    await ensureRules(dir);
    await writeFile(path.join(dir, RULES_FILE), old);
    await ensureRules(dir);
    assert.match((await readRules(dir)) ?? "", /open_thread/);
    assert.equal(await readFile(path.join(dir, ".lilac", "rules", "SKILL.previous.md"), "utf8"), old);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
