import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { ensureGitignore, ensureRootCommit, ignoredPaths, openRepo, runGit, visibleFiles } from "./git.js";

const exec = promisify(execFile);

test("visibleFiles lists tracked and new files, and skips ignored trees and deleted files", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-files-"));
  try {
    await writeFile(path.join(dir, ".gitignore"), "outputs/\n");
    await writeFile(path.join(dir, "kept.md"), "x");
    await writeFile(path.join(dir, "removed.md"), "x");
    const repo = await openRepo(dir);
    await ensureGitignore(repo);
    await ensureRootCommit(repo, "init");

    await writeFile(path.join(dir, "new.md"), "x");
    await mkdir(path.join(dir, "outputs"));
    await writeFile(path.join(dir, "outputs", "huge.npy"), "x");
    await rm(path.join(dir, "removed.md"));

    const files = await visibleFiles(repo);
    assert.ok(files.includes("kept.md") && files.includes("new.md"));
    assert.ok(!files.includes("removed.md"), "a deleted file is gone");
    assert.ok(!files.some((file) => file.startsWith("outputs/")), "ignored trees are never listed");
    // The same git view the walk-free list is built on.
    assert.equal((await runGit(repo, ["check-ignore", "outputs/huge.npy"])).trim(), "outputs/huge.npy");
    // What the file list hides is what `ignoredPaths` reports, an ignored folder as a single entry.
    assert.ok((await ignoredPaths(repo)).includes("outputs/"));
    assert.ok(!(await ignoredPaths(repo)).includes("new.md"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a project inside another repo is the git root an agent started there discovers", async () => {
  const parent = await mkdtemp(path.join(tmpdir(), "lilac-parent-"));
  const child = path.join(parent, "SystemModeler");
  try {
    await exec("git", ["init", "-q", "-b", "main"], { cwd: parent });
    await writeFile(path.join(parent, "keep.txt"), "keep\n");
    await exec("git", ["add", "--", "keep.txt"], { cwd: parent });
    await exec(
      "git",
      ["-c", "user.email=lilac@local", "-c", "user.name=lilac", "commit", "-q", "-m", "keep"],
      {
        cwd: parent,
      },
    );
    // The outer repo hides env folders and plots. The project tree does not.
    await writeFile(path.join(parent, ".gitignore"), "*env/\n*.png\n");
    await mkdir(path.join(child, "results"), { recursive: true });
    await mkdir(path.join(child, "hud-buck-env"), { recursive: true });
    await writeFile(path.join(child, "lilac.toml"), 'name = "SystemModeler"\n');
    await writeFile(path.join(child, "GridInverterFRT.mo"), "model GridInverterFRT\nend GridInverterFRT;\n");
    await writeFile(path.join(child, "results", "plot.png"), "png");
    await writeFile(path.join(child, "hud-buck-env", "note.txt"), "env\n");

    await openRepo(child);

    const top = (await exec("git", ["-C", child, "rev-parse", "--show-toplevel"])).stdout.trim();
    assert.equal(top, await realpath(child));
    const listed = (
      await exec("git", ["-C", child, "ls-files", "--cached", "--others", "--exclude-standard"])
    ).stdout;
    assert.match(listed, /GridInverterFRT\.mo/);
    assert.match(listed, /results\/plot\.png/);
    assert.match(listed, /hud-buck-env\/note\.txt/);
    assert.equal((await readFile(path.join(child, ".git"), "utf8")).trim(), "gitdir: .lilac/git");
    assert.equal((await lstat(path.join(child, ".lilac", "git"))).isDirectory(), true);
    // The parent still owns its own file. The gitfile is not a second history for it.
    const parentFiles = (await exec("git", ["-C", parent, "ls-files"])).stdout;
    assert.match(parentFiles, /keep\.txt/);
    const parentStatus = (await exec("git", ["-C", parent, "status", "--short"])).stdout;
    assert.doesNotMatch(parentStatus, /keep\.txt/);
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});
