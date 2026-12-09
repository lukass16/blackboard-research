import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { Orchestrator } from "./orchestrator.js";
import { openProject } from "./project.js";
import { openResearch } from "./research/tree.js";
import { openReview } from "./review.js";
import { Trace } from "./trace.js";

const exec = promisify(execFile);

test("a turn that edits and adds notes leaves a baseline for each, and a keep clears it", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-review-"));
  await writeFile(path.join(dir, "a.md"), "# A\n\nold\n");
  await writeFile(path.join(dir, "b.md"), "# B\n");
  const project = await openProject(dir);
  const review = openReview(project);
  try {
    const start = await review.snapshot();
    await writeFile(path.join(dir, "a.md"), "# A\n\nnew\n");
    await writeFile(path.join(dir, "c.md"), "fresh\n");

    assert.deepEqual(await review.finish(start), { "a.md": "# A\n\nold\n", "c.md": "" });
    assert.deepEqual(review.list(), { "a.md": "# A\n\nold\n", "c.md": "" });

    review.set("a.md", null);
    assert.deepEqual(review.list(), { "c.md": "" });
  } finally {
    project.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("a second turn on the same note keeps the first baseline", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-review-"));
  await writeFile(path.join(dir, "a.md"), "one\n");
  const project = await openProject(dir);
  const review = openReview(project);
  try {
    let start = await review.snapshot();
    await writeFile(path.join(dir, "a.md"), "two\n");
    await review.finish(start);

    start = await review.snapshot();
    await writeFile(path.join(dir, "a.md"), "three\n");
    assert.deepEqual(await review.finish(start), { "a.md": "one\n" });
  } finally {
    project.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("a revert after an agent turn is recorded by the next commit", { timeout: 20_000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-review-"));
  const note = path.join(dir, "note.md");
  await writeFile(note, "# Note\n\nold\n");
  const project = await openProject(dir);
  const research = await openResearch(dir);
  const orchestrator = new Orchestrator(project, new Trace(), async (turn) => {
    await research.commitTurn(turn);
  });
  const show = async (revision: string) =>
    (await exec("git", ["-C", dir, "show", `${revision}:note.md`])).stdout;
  try {
    await research.ensureQuestion("reviewable", "Does the note stay reviewable?");
    await orchestrator.route(`@echo ! printf '# Note\\n\\nnew\\n' > ${note}`);
    assert.equal(await show("HEAD"), "# Note\n\nnew\n");

    // The user reverts the block in the editor, which saves the old text.
    await project.writeNote("note.md", "# Note\n\nold\n", "# Note\n\nnew\n");
    await orchestrator.route("@echo carry on");
    assert.equal(await show("HEAD"), "# Note\n\nold\n");
  } finally {
    await orchestrator.close();
    project.close();
    await rm(dir, { recursive: true, force: true });
  }
});
