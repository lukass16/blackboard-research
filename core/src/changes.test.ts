import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { openChanges } from "./changes.js";
import { openProject } from "./project.js";
import { commitAll, ensureRootCommit, openRepo } from "./research/git.js";

test("changes show the working tree and past commits, and refuse a non-hash commit", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-"));
  try {
    await writeFile(path.join(dir, "a.py"), "print(1)\n");
    const repo = await openRepo(dir);
    await ensureRootCommit(repo, "Start");
    const changes = openChanges(repo, dir);
    assert.equal(await changes.diff(), "");

    // An edit to a tracked file and a brand-new file both appear against HEAD.
    await writeFile(path.join(dir, "a.py"), "print(2)\n");
    await writeFile(path.join(dir, "b.py"), "x = 1\n");
    const working = await changes.diff();
    assert.match(working, /-print\(1\)\n\+print\(2\)/);
    assert.match(working, /\+\+\+ b\/b\.py[\s\S]*\+x = 1/);
    assert.doesNotMatch(await changes.diff(undefined, "a.py"), /b\.py/);

    const hash = await commitAll(repo, "Bump");
    assert.deepEqual(
      (await changes.log()).map((commit) => commit.subject),
      ["Bump", "Start"],
    );
    assert.match(await changes.diff(hash), /\+print\(2\)/);
    await assert.rejects(changes.diff("--output=x"), /Not a commit/);
  } finally {
    await rm(dir, { recursive: true });
  }
});

test("readFileBytes returns bytes, or only the size past the limit", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-"));
  try {
    await writeFile(path.join(dir, "f.bin"), Buffer.from([0, 1, 2, 3]));
    const project = await openProject(dir);
    assert.deepEqual((await project.readFileBytes("f.bin", 10)).bytes, Buffer.from([0, 1, 2, 3]));
    assert.deepEqual(await project.readFileBytes("f.bin", 2), { size: 4, bytes: undefined });
    await assert.rejects(project.readFileBytes("../x", 10), /Outside the project/);
    project.close();
  } finally {
    await rm(dir, { recursive: true });
  }
});
