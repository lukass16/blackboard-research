import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { directoryLinkTargets, openProject } from "./project.js";
import { ignoredPaths, openRepo, runGit, visibleFiles } from "./research/git.js";

async function projectWith(name: string, markdown: string) {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-"));
  const file = path.join(dir, name);
  await writeFile(file, markdown);
  const project = await openProject(dir);
  return { dir, file, project };
}

test("listFiles skips hidden folders and build junk, and keeps the rest of the tree", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-"));
  await writeFile(path.join(dir, "note.md"), "Hi\n");
  await writeFile(path.join(dir, "lilac.toml"), "");
  await mkdir(path.join(dir, "src"));
  await writeFile(path.join(dir, "src", "run.py"), "print(1)\n");
  await mkdir(path.join(dir, "src", "__pycache__"));
  await writeFile(path.join(dir, "src", "__pycache__", "run.cpython-312.pyc"), "");
  await writeFile(path.join(dir, "stale.pyc"), "");
  await mkdir(path.join(dir, ".git"));
  await writeFile(path.join(dir, ".git", "config"), "");
  await mkdir(path.join(dir, ".lilac", "traces"), { recursive: true });
  await writeFile(path.join(dir, ".lilac", "traces", "turn.jsonl"), "");
  await mkdir(path.join(dir, ".lilac", "attachments"), { recursive: true });
  await writeFile(path.join(dir, ".lilac", "attachments", "plot.png"), "png");
  const project = await openProject(dir);
  try {
    assert.deepEqual(await project.listFiles(), [
      ".lilac/attachments/plot.png",
      "lilac.toml",
      "note.md",
      "src/run.py",
    ]);
    assert.deepEqual(await project.listNotes(), ["note.md"]);
  } finally {
    project.close();
    await rm(dir, { recursive: true });
  }
});

test("writeNote refuses paths outside the project", async () => {
  const { dir, file, project } = await projectWith("note.md", "Hello\n");
  const outside = path.join(tmpdir(), `lilac-escape-${process.pid}.md`);
  try {
    await assert.rejects(() => project.writeNote("../escape.md", "nope\n", "Hello\n"));
    await assert.rejects(() => project.writeNote(outside, "nope\n", "Hello\n"));
    await assert.rejects(() => project.readNote("../escape.md"));
    assert.equal(await readFile(file, "utf8"), "Hello\n");
    await assert.rejects(() => readFile(outside, "utf8"));
  } finally {
    project.close();
    await rm(dir, { recursive: true });
    await rm(outside, { force: true });
  }
});

test("writeNote refuses a symlink that points outside the project", async () => {
  const { dir, project } = await projectWith("note.md", "Hello\n");
  const outside = await mkdtemp(path.join(tmpdir(), "lilac-out-"));
  const secret = path.join(outside, "secret.md");
  await writeFile(secret, "secret\n");
  await symlink(secret, path.join(dir, "linked.md"));
  try {
    await assert.rejects(() => project.writeNote("linked.md", "pwned\n", "secret\n"));
    assert.equal(await readFile(secret, "utf8"), "secret\n");
  } finally {
    project.close();
    await rm(dir, { recursive: true });
    await rm(outside, { recursive: true });
  }
});

test("frontmatter bytes survive a body edit", async () => {
  const source = "---\nquestion: how-does-gamma-shape-the-envelope\nstatus: open\n---\n\n# Old\n";
  const { dir, file, project } = await projectWith("note.md", source);
  try {
    const incoming = "---\nquestion: changed\n---\n\n# New\n";
    const written = await project.writeNote("note.md", incoming, source);
    const disk = await readFile(file, "utf8");
    assert.equal(disk, "---\nquestion: how-does-gamma-shape-the-envelope\nstatus: open\n---\n\n# New\n");
    assert.equal(written, disk);
  } finally {
    project.close();
    await rm(dir, { recursive: true });
  }
});

test("an unchanged note is not rewritten", async () => {
  const source = "---\nid: q1\n---\n# Same\n";
  const { dir, file, project } = await projectWith("note.md", source);
  try {
    const before = await readFile(file);
    const written = await project.writeNote("note.md", source, source);
    assert.equal(written, source);
    assert.deepEqual(await readFile(file), before);
  } finally {
    project.close();
    await rm(dir, { recursive: true });
  }
});

test("a save is not reported as an external change", async () => {
  const { dir, project } = await projectWith("note.md", "Hello\n");
  const changes: string[] = [];
  project.onNoteChange((_note, markdown) => changes.push(markdown));
  try {
    await project.writeNote("note.md", "Hello there\n", "Hello\n");
    await new Promise((resolve) => setTimeout(resolve, 120));
    assert.deepEqual(changes, []);
  } finally {
    project.close();
    await rm(dir, { recursive: true });
  }
});

test("an external write reloads and is not overwritten", async () => {
  const source = "Hello\n";
  const { dir, file, project } = await projectWith("note.md", source);
  const changes: string[] = [];
  project.onNoteChange((_note, markdown) => changes.push(markdown));
  try {
    // macOS FSEvents can drop a write that lands before the watcher is armed, or report the
    // file before the bytes are there. Wait until the reload is the text we wrote.
    const deadline = Date.now() + 2000;
    while (changes.at(-1) !== "from the agent\n" && Date.now() < deadline) {
      await writeFile(file, "from the agent\n");
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(changes.at(-1), "from the agent\n");
    const written = await project.writeNote("note.md", "from the editor\n", source);
    assert.equal(written, "from the agent\n");
    assert.equal(await readFile(file, "utf8"), "from the agent\n");
  } finally {
    project.close();
    await rm(dir, { recursive: true });
  }
});

test("a file source replaces the walk, drops hidden names and junk, and keeps dropped attachments", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-"));
  await mkdir(path.join(dir, ".lilac", "attachments"), { recursive: true });
  await writeFile(path.join(dir, ".lilac", "attachments", "dropped.png"), "");
  const project = await openProject(dir);
  // The walk would find nothing here; only the source knows these.
  project.useFileSource(
    async () => ["a.md", "src/run.py", ".hidden/x.md", "src/__pycache__/x.pyc"],
    async () => [],
  );
  assert.deepEqual(await project.listFiles(), [".lilac/attachments/dropped.png", "a.md", "src/run.py"]);
  project.close();
});

test("a failing file source falls back to walking the folder", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-"));
  await writeFile(path.join(dir, "note.md"), "Hi\n");
  const project = await openProject(dir);
  project.useFileSource(
    async () => {
      throw new Error("git is gone");
    },
    async () => [],
  );
  assert.deepEqual(await project.listFiles(), ["note.md"]);
  project.close();
});

test("listIgnored gives ignored files and unopened folders, then one level of a folder on request", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-"));
  await mkdir(path.join(dir, "outputs", "run1"), { recursive: true });
  await mkdir(path.join(dir, "outputs", "node_modules"), { recursive: true });
  await writeFile(path.join(dir, "outputs", "plot.png"), "");
  await writeFile(path.join(dir, "outputs", ".cache"), "");
  await writeFile(path.join(dir, "outputs", "run1", "deep.csv"), "");
  const project = await openProject(dir);
  // As git reports them: the folder is one entry, a loose ignored file sits where it is.
  project.useFileSource(
    async () => [],
    async () => ["outputs/", "results/plot.png", ".lilac/env/", "node_modules/", ".git/"],
  );

  assert.deepEqual(await project.listIgnored(), [
    { path: "outputs", dir: true },
    { path: "results/plot.png", dir: false },
  ]);
  // One level only: `run1` is a folder to open later, its file is not listed yet.
  assert.deepEqual(await project.listIgnored("outputs"), [
    { path: "outputs/plot.png", dir: false },
    { path: "outputs/run1", dir: true },
  ]);
  assert.deepEqual(await project.listIgnored("outputs/run1"), [
    { path: "outputs/run1/deep.csv", dir: false },
  ]);
  await assert.rejects(project.listIgnored("../outside"), /Outside the project/);
  project.close();
});

test("session roots follow a committed directory symlink, not a file symlink or a gitignored one", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-"));
  const outside = await mkdtemp(path.join(tmpdir(), "lilac-out-"));
  try {
    await mkdir(path.join(outside, "hud-rlc-env"), { recursive: true });
    await writeFile(path.join(outside, "hud-rlc-env", "Lib.mo"), "lib\n");
    await mkdir(path.join(outside, "secret-dir"), { recursive: true });
    await writeFile(path.join(outside, "secret.txt"), "nope\n");
    await symlink(path.join(outside, "hud-rlc-env"), path.join(dir, "hud-rlc-env"));
    await symlink(path.join(outside, "secret.txt"), path.join(dir, "linked.txt"));
    await symlink(path.join(outside, "secret-dir"), path.join(dir, "secret-link"));
    await writeFile(path.join(dir, ".gitignore"), "secret-link\n");
    const repo = await openRepo(dir);
    await runGit(repo, ["add", "--", "hud-rlc-env", "linked.txt", ".gitignore"]);
    await runGit(repo, ["commit", "-q", "-m", "links"]);
    assert.deepEqual(directoryLinkTargets(dir), [await realpath(path.join(outside, "hud-rlc-env"))]);
  } finally {
    await rm(dir, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});

test("a directory symlink is a folder, a broken symlink stays a file, and a link cycle ends", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-"));
  const real = path.join(dir, "real");
  await mkdir(path.join(real, "sub"), { recursive: true });
  await writeFile(path.join(real, "sub", "a.txt"), "a");
  // Same three shapes the file tree was getting wrong: a link to a directory, a dangling link, a loop.
  await symlink(real, path.join(dir, "linkdir"));
  await symlink(path.join(dir, "missing"), path.join(dir, "broken"));
  await symlink("cycle", path.join(dir, "cycle"));
  await mkdir(path.join(dir, "loop"));
  await writeFile(path.join(dir, "loop", "a.txt"), "a");
  await symlink(path.join(dir, "loop"), path.join(dir, "loop", "again"));
  await symlink(real, path.join(dir, "ignored-link"));
  await writeFile(path.join(dir, ".gitignore"), "ignored-link\n");
  const box = path.join(dir, "box");
  await mkdir(box);
  await symlink(real, path.join(box, "linkdir"));
  await symlink(path.join(dir, "missing"), path.join(box, "broken"));
  await symlink("cycle", path.join(box, "cycle"));
  const project = await openProject(dir);
  try {
    // Git's own listing, which is what the desktop tree reads. It does not follow a symlink.
    const repo = await openRepo(dir);
    project.useFileSource(
      () => visibleFiles(repo),
      () => ignoredPaths(repo),
    );
    const listed = await project.listFileTree();
    // The link to a directory is a folder. The broken link and the cycle stay files. Nothing walks the cycle.
    assert.equal(listed.files.includes("linkdir"), false);
    assert.ok(listed.symlinks.includes("linkdir"));
    assert.ok(listed.files.includes("broken"));
    assert.ok(listed.files.includes("cycle"));
    assert.ok(listed.symlinks.includes("broken") && listed.symlinks.includes("cycle"));
    assert.equal(
      listed.files.some((file) => file.startsWith("cycle/") || file.startsWith("loop/again/")),
      false,
    );
    assert.ok(listed.symlinks.includes("loop/again"));
    assert.deepEqual(await project.listIgnored("linkdir"), [{ path: "linkdir/sub", dir: true }]);
    assert.deepEqual(
      (await project.listIgnored()).find((entry) => entry.path === "ignored-link"),
      { path: "ignored-link", dir: true, symlink: true },
    );
    // One level of a real folder: the link to a directory opens, the other two stay files.
    assert.deepEqual(await project.listIgnored("box"), [
      { path: "box/broken", dir: false, symlink: true },
      { path: "box/cycle", dir: false, symlink: true },
      { path: "box/linkdir", dir: true, symlink: true },
    ]);
  } finally {
    project.close();
  }

  // No git view: the folder walk is the fallback, and it must stop on the directory cycle.
  const walked = await openProject(dir);
  try {
    const files = await walked.listFiles();
    assert.ok(files.includes("loop/a.txt"));
    assert.ok(files.includes("broken"));
    assert.ok(files.includes("linkdir/sub/a.txt") || files.includes("linkdir/"));
    assert.equal(
      files.some((file) => file.startsWith("loop/again/")),
      false,
    );
  } finally {
    walked.close();
    await rm(dir, { recursive: true, force: true });
  }
});
