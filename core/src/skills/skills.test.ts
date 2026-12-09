import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { lstat, mkdir, mkdtemp, readFile, readlink, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { GRAPH_USAGE } from "../graph/command.js";
import { TOOLS } from "../research/mcp.js";
import { TASK_TOOLS } from "../tasks/mcp.js";
import { AGENT_LIMITS } from "../tasks/store.js";
import { addSkill, parseSource } from "./add.js";
import { listSkills, readLock, syncSkills, validateSkill } from "./skills.js";

async function temp(prefix: string) {
  return realpath(await mkdtemp(path.join(tmpdir(), prefix)));
}

async function writeSkill(dir: string, name: string, header: string, extra: Record<string, string> = {}) {
  await mkdir(path.join(dir, name), { recursive: true });
  await writeFile(path.join(dir, name, "SKILL.md"), `---\n${header}\n---\n\n# ${name}\n`);
  for (const [file, text] of Object.entries(extra)) {
    await mkdir(path.dirname(path.join(dir, name, file)), { recursive: true });
    await writeFile(path.join(dir, name, file), text);
  }
}

test("a skill must name its folder and describe itself", async () => {
  const dir = await temp("lilac-skills-");
  try {
    await writeSkill(
      dir,
      "good",
      "name: good\ndescription: Does a thing.\nlicense: MIT\nallowed-tools: Read",
    );
    const { skill, warnings } = await validateSkill(path.join(dir, "good"));
    assert.deepEqual(skill, { name: "good", description: "Does a thing.", license: "MIT" });
    assert.match(warnings[0], /allowed-tools/);

    await writeSkill(dir, "wrong", "name: other\ndescription: x");
    await assert.rejects(validateSkill(path.join(dir, "wrong")), /must equal the folder/);
    await writeSkill(dir, "Bad_Name", "name: Bad_Name\ndescription: x");
    await assert.rejects(validateSkill(path.join(dir, "Bad_Name")), /lowercase/);
    await writeSkill(dir, "mute", "name: mute");
    await assert.rejects(validateSkill(path.join(dir, "mute")), /description is required/);
    await writeSkill(dir, "long", `name: long\ndescription: ${"x".repeat(1025)}`);
    await assert.rejects(validateSkill(path.join(dir, "long")), /over 1024/);
    await mkdir(path.join(dir, "empty"));
    await assert.rejects(validateSkill(path.join(dir, "empty")), /no SKILL.md/);
  } finally {
    await rm(dir, { recursive: true });
  }
});

test("a session links the lab's skills where agents read them, and leaves a user's own alone", async () => {
  const root = await temp("lilac-skills-");
  try {
    await writeSkill(
      path.join(root, ".lilac", "skills"),
      "lab-method",
      "name: lab-method\ndescription: Our method.",
    );
    await writeSkill(path.join(root, ".lilac", "skills"), "broken", "name: broken");
    // A skill the user keeps for themselves under the same folder.
    await writeSkill(path.join(root, ".claude", "skills"), "mine", "name: mine\ndescription: Private.");

    const skills = await syncSkills(root);
    // First-party skills are copied in on first open, and the lock records them.
    assert.deepEqual(
      skills.map((skill) => [skill.name, skill.source, Boolean(skill.error)]),
      [
        ["artefacts", "lilac", false],
        ["asd-ste100", "lilac", false],
        ["broken", "local", true],
        ["graph", "lilac", false],
        ["lab-method", "local", false],
        ["lilac-research", "lilac", false],
        ["lilac-tasks", "lilac", false],
        ["literature-sweep", "lilac", false],
        ["memory", "lilac", false],
        ["plot-guideline", "lilac", false],
        ["widget-progress", "lilac", false],
        ["widget-table", "lilac", false],
      ],
    );
    assert.equal((await readLock(root))["lilac-research"].source, "lilac");

    const links = path.join(root, ".claude", "skills");
    assert.equal(
      await readlink(path.join(links, "lab-method")),
      path.join("..", "..", ".lilac", "skills", "lab-method"),
    );
    await assert.rejects(lstat(path.join(links, "broken")));
    assert.ok((await lstat(path.join(links, "mine"))).isDirectory());
    // Agents read through the link.
    assert.match(await readFile(path.join(links, "lab-method", "SKILL.md"), "utf8"), /Our method/);
    const ignored = (await readFile(path.join(links, ".gitignore"), "utf8")).split("\n");
    assert.ok(ignored.includes("lab-method") && !ignored.includes("mine") && !ignored.includes("broken"));

    // A removed skill loses its link; an edited first-party copy is not overwritten.
    await rm(path.join(root, ".lilac", "skills", "lab-method"), { recursive: true });
    await writeFile(
      path.join(root, ".lilac", "skills", "plot-guideline", "SKILL.md"),
      "---\nname: plot-guideline\ndescription: Edited.\n---\n",
    );
    await syncSkills(root);
    await assert.rejects(lstat(path.join(links, "lab-method")));
    assert.equal(
      (await listSkills(root)).find((skill) => skill.name === "plot-guideline")?.description,
      "Edited.",
    );
  } finally {
    await rm(root, { recursive: true });
  }
});

test("a source is pinned to a full commit", () => {
  const sha = "a".repeat(40);
  assert.deepEqual(parseSource(`K-Dense-AI/scientific-agent-skills/skills/sympy/@${sha}`), {
    repo: "K-Dense-AI/scientific-agent-skills",
    path: "skills/sympy",
    commit: sha,
  });
  assert.throws(() => parseSource("owner/repo/skills/sympy@main"), /Expected/);
  assert.throws(() => parseSource("owner/repo/skills/sympy@abc1234"), /Expected/);
});

test("add copies a pinned skill, records the lock, and shows every file first", {
  timeout: 30_000,
}, async () => {
  const hosting = await temp("lilac-host-");
  const root = await temp("lilac-skills-");
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: path.join(hosting, "lab", "skills.git"), encoding: "utf8" });
  try {
    // A local repository stands in for GitHub, so the test needs no internet.
    const repo = path.join(hosting, "lab", "skills.git");
    await mkdir(repo, { recursive: true });
    await writeSkill(path.join(repo, "skills"), "demo", "name: demo\ndescription: A demo.", {
      "scripts/run.py": "print('hi')\n",
      "references/notes.md": "notes\n",
    });
    await writeFile(path.join(repo, "LICENSE"), "MIT License\n\nCopyright\n");
    git("init", "-q", "-b", "main");
    git("config", "uploadpack.allowFilter", "true");
    git("config", "uploadpack.allowAnySHA1InWant", "true");
    git("add", "-A");
    git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "demo");
    const commit = git("rev-parse", "HEAD").trim();

    const host = `file://${hosting}`;
    const refused = await addSkill(root, `lab/skills/skills/demo@${commit}`, async () => false, host);
    assert.equal(refused, undefined);
    assert.deepEqual(await listSkills(root), []);

    const seen = await addSkill(
      root,
      `lab/skills/skills/demo@${commit}`,
      async (review) => {
        assert.deepEqual(
          review.files.map((file) => [file.path, file.runnable]),
          [
            ["SKILL.md", false],
            ["references/notes.md", false],
            ["scripts/run.py", true],
          ],
        );
        return true;
      },
      host,
    );
    assert.equal(seen?.license, "MIT License");
    assert.deepEqual(await readLock(root), {
      demo: { source: "lab/skills/skills/demo", commit, license: "MIT License" },
    });
    assert.equal((await listSkills(root))[0].name, "demo");
    assert.equal(
      await readFile(path.join(root, ".lilac", "skills", "demo", "scripts", "run.py"), "utf8"),
      "print('hi')\n",
    );
  } finally {
    await rm(hosting, { recursive: true });
    await rm(root, { recursive: true });
  }
});

test("the first-party skills carry the guidance the prompt used to", async () => {
  const research = await readFile(new URL("../../skills/lilac-research/SKILL.md", import.meta.url), "utf8");
  for (const phrase of [
    `${AGENT_LIMITS.text} characters`,
    "one sentence",
    "list_questions",
    "Do not open a duplicate",
  ]) {
    assert.ok(research.toLowerCase().includes(phrase.toLowerCase()), phrase);
  }
  const plots = await readFile(new URL("../../skills/plot-guideline/SKILL.md", import.meta.url), "utf8");
  assert.match(plots, /var\(--text\)/);
});

test("the sample projects carry the current lilac-research skill", async () => {
  const shipped = await readFile(new URL("../../skills/lilac-research/SKILL.md", import.meta.url), "utf8");
  for (const example of ["welcome", "nlse"]) {
    const seeded = new URL(
      `../../../examples/${example}/.lilac/skills/lilac-research/SKILL.md`,
      import.meta.url,
    );
    assert.equal(await readFile(seeded, "utf8"), shipped, example);
  }
});

test("the graph skill is valid and names only commands lilac graph has", async () => {
  const dir = fileURLToPath(new URL("../../skills/graph", import.meta.url));
  await validateSkill(dir);
  const text = await readFile(path.join(dir, "SKILL.md"), "utf8");
  const known = /<([^>]+)>/.exec(GRAPH_USAGE)?.[1].split("|") ?? [];
  const named = [...text.matchAll(/lilac graph ([a-z]+)/g)].map((match) => match[1]);
  assert.ok(named.includes("query"));
  assert.deepEqual(
    named.filter((verb) => !known.includes(verb)),
    [],
  );
});

test("the tasks skill is valid and names only tools and limits the core has", async () => {
  const dir = fileURLToPath(new URL("../../skills/lilac-tasks", import.meta.url));
  await validateSkill(dir);
  const text = await readFile(path.join(dir, "SKILL.md"), "utf8");
  const named = [...text.matchAll(/`([a-z]+_[a-z]+)`/g)].map((match) => match[1]);
  // It names every task tool, and for research mode some of the other tools the server has.
  for (const tool of TASK_TOOLS) assert.ok(named.includes(tool.name), tool.name);
  const known = TOOLS.map((tool) => tool.name);
  assert.deepEqual(
    named.filter((name) => !known.includes(name ?? "")),
    [],
  );
  for (const limit of [
    AGENT_LIMITS.text,
    AGENT_LIMITS.depth,
    AGENT_LIMITS.openChildren,
    AGENT_LIMITS.pendingEach,
    AGENT_LIMITS.pendingTotal,
  ])
    assert.match(text, new RegExp(`\\b${limit}\\b`));
});
