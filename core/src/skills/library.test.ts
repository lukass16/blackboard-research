import assert from "node:assert/strict";
import { lstat, mkdir, mkdtemp, readFile, readlink, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { composedProfile, writeProfile } from "../profiles/store.js";
import {
  assignedSkillText,
  copySkill,
  createSkill,
  importSkills,
  listLibrary,
  readSkill,
  removeSkill,
} from "./library.js";
import { syncSkills } from "./skills.js";

async function temp(prefix: string) {
  return mkdtemp(path.join(tmpdir(), prefix));
}

async function writeSkill(
  dir: string,
  name: string,
  description: string,
  body = "Do the thing.",
  extra?: string,
) {
  await mkdir(path.join(dir, name), { recursive: true });
  await writeFile(
    path.join(dir, name, "SKILL.md"),
    `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}\n`,
  );
  if (extra) {
    await mkdir(path.join(dir, name, "scripts"), { recursive: true });
    await writeFile(path.join(dir, name, "scripts", "run.py"), extra);
  }
}

test("create writes a skill folder, and the app library is a second scope", async () => {
  const root = await temp("lilac-library-");
  const app = path.join(root, "app-skills");
  try {
    const created = await createSkill(
      root,
      { name: "lab-notes", description: "How to write notes.", body: "Use one sentence.", scope: "project" },
      app,
    );
    const project = created.find((skill) => skill.name === "lab-notes");
    assert.equal(project?.scope, "project");
    assert.equal(project?.description, "How to write notes.");
    const file = await readFile(path.join(root, ".lilac", "skills", "lab-notes", "SKILL.md"), "utf8");
    assert.match(file, /name: lab-notes/);
    assert.match(file, /description: How to write notes\./);
    assert.match(file, /Use one sentence\./);

    await createSkill(
      root,
      { name: "lab-notes", description: "Saved for every project.", body: "Keep it short.", scope: "app" },
      app,
    );
    const both = await listLibrary(root, app);
    assert.deepEqual(
      both.filter((skill) => skill.name === "lab-notes").map((skill) => [skill.scope, skill.source]),
      [
        ["project", "local"],
        ["app", "app"],
      ],
    );
    await assert.rejects(
      createSkill(root, { name: "Bad Name", description: "x", body: "", scope: "project" }, app),
      /lowercase/,
    );
    await assert.rejects(
      createSkill(root, { name: "lab-notes", description: "again", body: "", scope: "project" }, app),
      /already exists/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("import copies a file, a skill folder, and a directory of skills", async () => {
  const root = await temp("lilac-library-");
  const app = path.join(root, "app-skills");
  const incoming = path.join(root, "incoming");
  try {
    await mkdir(incoming, { recursive: true });
    await writeFile(
      path.join(incoming, "SKILL.md"),
      "---\nname: loose-note\ndescription: A single file.\n---\n\nFrom a file.\n",
    );
    await importSkills(root, path.join(incoming, "SKILL.md"), "app", app);
    assert.match(await readFile(path.join(app, "loose-note", "SKILL.md"), "utf8"), /From a file/);

    await writeSkill(path.join(incoming, "pack"), "packed", "A folder.", "From a folder.", "print(1)\n");
    await importSkills(root, path.join(incoming, "pack", "packed"), "project", app);
    assert.equal(
      await readFile(path.join(root, ".lilac", "skills", "packed", "scripts", "run.py"), "utf8"),
      "print(1)\n",
    );

    await writeSkill(path.join(incoming, "many"), "one", "First.");
    await writeSkill(path.join(incoming, "many"), "two", "Second.");
    await importSkills(root, path.join(incoming, "many"), "app", app);
    const names = (await listLibrary(root, app)).map((skill) => `${skill.scope}/${skill.name}`);
    assert.ok(names.includes("app/one") && names.includes("app/two"));
    await assert.rejects(importSkills(root, app, "app", app), /outside that library/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a skill copies between the project and the app, and delete stays deleted", async () => {
  const root = await temp("lilac-library-");
  const app = path.join(root, "app-skills");
  try {
    await createSkill(
      root,
      { name: "lab-notes", description: "Notes.", body: "Be brief.", scope: "project" },
      app,
    );
    await copySkill(root, "lab-notes", "project", "app", app);
    assert.match(await readFile(path.join(app, "lab-notes", "SKILL.md"), "utf8"), /Be brief/);
    await assert.rejects(copySkill(root, "lab-notes", "project", "app", app), /already exists/);

    await assert.rejects(copySkill(root, "lab-notes", "app", "project", app), /already exists/);

    const removed = await removeSkill(root, "lab-notes", "project", app);
    assert.equal(
      removed.some((skill) => skill.scope === "project" && skill.name === "lab-notes"),
      false,
    );
    await assert.rejects(lstat(path.join(root, ".claude", "skills", "lab-notes")));
    assert.equal(
      (await listLibrary(root, app)).some((skill) => skill.scope === "app" && skill.name === "lab-notes"),
      true,
    );

    await syncSkills(root);
    await removeSkill(root, "plot-guideline", "project", app);
    await syncSkills(root);
    assert.equal(
      (await listLibrary(root, app)).some((skill) => skill.name === "plot-guideline"),
      false,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("claude, codex, and agents folders show up once, and a lilac link does not", async () => {
  const root = await temp("lilac-library-");
  const app = path.join(root, "app-skills");
  try {
    await createSkill(
      root,
      { name: "lab-notes", description: "Notes.", body: "Be brief.", scope: "project" },
      app,
    );
    assert.equal(
      await readlink(path.join(root, ".claude", "skills", "lab-notes")),
      path.join("..", "..", ".lilac", "skills", "lab-notes"),
    );
    await writeSkill(path.join(root, ".claude", "skills"), "mine", "Private.");
    await writeSkill(path.join(root, ".codex", "skills"), "codex-only", "Codex.");
    await writeSkill(path.join(root, ".agents", "skills"), "shared", "Shared.");
    const listed = await listLibrary(root, app);
    const row = (name: string) => listed.find((skill) => skill.name === name);
    assert.equal(listed.filter((skill) => skill.name === "lab-notes").length, 1);
    assert.equal(row("mine")?.source, "claude");
    assert.equal(row("codex-only")?.source, "codex");
    assert.equal(row("shared")?.source, "agents");
    assert.equal(row("mine")?.scope, "project");

    const read = await readSkill(root, "project", "codex-only", app);
    assert.match(read.markdown, /Codex/);
    assert.match(read.text, /Skill codex-only\. Codex\./);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("assigned skill text is the procedure, and a missing skill is skipped", async () => {
  const root = await temp("lilac-library-");
  const app = path.join(root, "app-skills");
  try {
    await createSkill(
      root,
      { name: "lab-notes", description: "How to write notes.", body: "Use one sentence.", scope: "app" },
      app,
    );
    const text = await assignedSkillText(root, ["app/lab-notes", "app/missing"], app);
    assert.match(text, /Skill lab-notes\. How to write notes\./);
    assert.match(text, /Use one sentence\./);
    assert.equal(text.includes("missing"), false);

    await writeProfile(root, "Lead", { traits: [], skills: ["app/lab-notes"], body: "Be plain." });
    const composed = await composedProfile(root, "Lead", app);
    assert.match(composed, /Be plain\./);
    assert.match(composed, /Use one sentence\./);
    assert.equal(await composedProfile(root, "Theory", app), "");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
