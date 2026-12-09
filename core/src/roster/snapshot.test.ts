import assert from "node:assert/strict";
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { DEFAULT_ROSTER } from "../channel/roster.js";
import { writeProfile } from "../profiles/store.js";
import type { RosterSnapshot } from "../protocol.js";
import { emptyProject, removeAll, TEAM_TOML, teamProject } from "./fake-team.test-helper.js";
import { applySnapshot, readSnapshot, snapshotHash } from "./snapshot.js";

const tree = async (dir: string) => ((await readdir(dir, { recursive: true })) as string[]).sort();

test("read then apply into an empty project gives the same team, profiles and skill", async () => {
  const { root: source, appDir } = await teamProject();
  const target = await emptyProject();
  try {
    const snapshot = await readSnapshot(source, appDir);
    assert.deepEqual(
      snapshot.agents.map((agent) => [agent.member.name, agent.profile === ""]),
      [
        ["Lead", true],
        ["Theory", false],
      ],
    );
    assert.deepEqual(Object.keys(snapshot.skills ?? {}), ["project/lab-notes"]);

    await applySnapshot(target, snapshot, appDir);

    assert.equal(await readFile(path.join(target, "lilac.toml"), "utf8"), TEAM_TOML);
    assert.equal(
      await readFile(path.join(target, ".lilac", "profiles", "Theory.md"), "utf8"),
      await readFile(path.join(source, ".lilac", "profiles", "Theory.md"), "utf8"),
    );
    assert.match(
      await readFile(path.join(target, ".lilac", "skills", "lab-notes", "SKILL.md"), "utf8"),
      /One sentence\./,
    );
    assert.deepEqual(await readSnapshot(target, appDir), snapshot);
    assert.equal(snapshotHash(await readSnapshot(target, appDir)), snapshotHash(snapshot));
  } finally {
    await removeAll(source, target, appDir);
  }
});

test("a second apply changes nothing", async () => {
  const { root: source, appDir } = await teamProject();
  const target = await emptyProject();
  try {
    const snapshot = await readSnapshot(source, appDir);
    await applySnapshot(target, snapshot, appDir);
    const files = ["lilac.toml", ".lilac/profiles/Theory.md", ".lilac/skills/lab-notes/SKILL.md"];
    const times = () => Promise.all(files.map(async (file) => (await stat(path.join(target, file))).mtimeMs));
    const before = await times();
    await new Promise((resolve) => setTimeout(resolve, 20));
    await applySnapshot(target, snapshot, appDir);
    assert.deepEqual(await times(), before);
  } finally {
    await removeAll(source, target, appDir);
  }
});

test("a bad snapshot is refused and nothing is written", async () => {
  const { root: source, appDir } = await teamProject();
  const target = await emptyProject();
  try {
    const good = await readSnapshot(source, appDir);
    const [lead, theory] = good.agents;
    assert.ok(lead && theory);

    const twoCoordinators: RosterSnapshot = {
      ...good,
      agents: [lead, { ...theory, member: { ...theory.member, coordinator: true } }],
    };
    await assert.rejects(applySnapshot(target, twoCoordinators, appDir), /exactly one coordinator/);

    const badProfile: RosterSnapshot = {
      ...good,
      agents: [lead, { ...theory, profile: "---\ntraits:\n  - nope\n---\n" }],
    };
    await assert.rejects(applySnapshot(target, badProfile, appDir), /Unknown trait "nope"/);

    const badSkill: RosterSnapshot = { ...good, skills: { "project/lab-notes": "no frontmatter" } };
    await assert.rejects(applySnapshot(target, badSkill, appDir), /no frontmatter/);

    await assert.rejects(applySnapshot(target, { agents: [] }, appDir), /1 to 24 agents/);
    assert.deepEqual(await tree(target), []);
  } finally {
    await removeAll(source, target, appDir);
  }
});

test("an existing skill is not overwritten, and a skill that ships with Lilac does not travel", async () => {
  const { root: source, appDir } = await teamProject();
  const { root: target } = await teamProject(appDir);
  try {
    await writeFile(
      path.join(target, ".lilac", "skills", "lab-notes", "SKILL.md"),
      "---\nname: lab-notes\ndescription: Mine.\n---\n\nMy own text.\n",
    );
    await applySnapshot(target, await readSnapshot(source, appDir), appDir);
    assert.match(
      await readFile(path.join(target, ".lilac", "skills", "lab-notes", "SKILL.md"), "utf8"),
      /My own text\./,
    );

    const shipped = (await readdir(new URL("../../skills/", import.meta.url)))[0];
    assert.ok(shipped);
    await writeProfile(source, "Lead", { traits: [], skills: [`project/${shipped}`], body: "" });
    const snapshot = await readSnapshot(source, appDir);
    assert.deepEqual(Object.keys(snapshot.skills ?? {}), ["project/lab-notes"]);
  } finally {
    await removeAll(source, target, appDir);
  }
});

test("applying a smaller team removes the profile of the agent that left", async () => {
  const { root, appDir } = await teamProject();
  try {
    const lead = DEFAULT_ROSTER[0];
    assert.ok(lead);
    await applySnapshot(root, { agents: [{ member: lead, profile: "" }] }, appDir);
    assert.deepEqual(await readdir(path.join(root, ".lilac", "profiles")), []);
    assert.equal((await readSnapshot(root, appDir)).agents.length, 1);
  } finally {
    await removeAll(root, appDir);
  }
});

test("the hash ignores key order, so a snapshot that went through a database matches", async () => {
  const { root, appDir } = await teamProject();
  try {
    const snapshot = await readSnapshot(root, appDir);
    const [first] = snapshot.agents;
    assert.ok(first);
    const reordered = {
      skills: snapshot.skills,
      agents: snapshot.agents.map((agent) => ({
        profile: agent.profile,
        member: Object.fromEntries(Object.entries(agent.member).reverse()),
      })),
    } as RosterSnapshot;
    assert.equal(snapshotHash(reordered), snapshotHash(snapshot));
    const edited = {
      ...snapshot,
      agents: [{ ...first, profile: "---\ntraits: []\n---\n" }, ...snapshot.agents.slice(1)],
    };
    assert.notEqual(snapshotHash(edited), snapshotHash(snapshot));
  } finally {
    await removeAll(root, appDir);
  }
});
