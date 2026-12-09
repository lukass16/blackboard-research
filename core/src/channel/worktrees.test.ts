import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { access, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  addWorktree,
  branches,
  ensureGitignore,
  ensureRootCommit,
  openRepo,
  type Repo,
  runGit,
  runGitIn,
} from "../research/git.js";
import {
  discardWorkerBranch,
  ensureAgentWorktree,
  fetchAgentBranches,
  mergeWorkerBranch,
  pruneAgentWorktrees,
  pushAgentBranch,
} from "./worktrees.js";

const exec = promisify(execFile);

async function present(file: string) {
  return access(file).then(
    () => true,
    () => false,
  );
}

async function tempProject() {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-wt-"));
  const repo = await openRepo(dir);
  await ensureGitignore(repo);
  await writeFile(path.join(dir, "NOTES.md"), "notes\n");
  await ensureRootCommit(repo, "init");
  return {
    dir,
    repo,
    async cleanup() {
      await rm(dir, { recursive: true, force: true });
    },
  };
}

/** A project nested in another repo, so lilac keeps history in `.lilac/git`. */
async function tempIsolated() {
  const parent = await mkdtemp(path.join(tmpdir(), "lilac-wt-parent-"));
  await exec("git", ["init", "-q", "-b", "main", parent]);
  const dir = path.join(parent, "proj");
  await mkdir(dir);
  const repo = await openRepo(dir);
  await ensureGitignore(repo);
  await writeFile(path.join(dir, "NOTES.md"), "notes\n");
  await ensureRootCommit(repo, "init");
  return {
    dir,
    repo,
    async cleanup() {
      await rm(parent, { recursive: true, force: true });
    },
  };
}

async function commitIn(cwd: string, name: string, text: string, message: string) {
  await writeFile(path.join(cwd, name), text);
  await runGitIn(cwd, ["add", "--", name]);
  await runGitIn(cwd, ["commit", "-q", "-m", message]);
}

async function merging(repo: Repo) {
  try {
    await runGit(repo, ["rev-parse", "--verify", "--quiet", "MERGE_HEAD"]);
    return true;
  } catch {
    return false;
  }
}

test("merge brings the worker commit onto the project branch and removes the checkout", async () => {
  const project = await tempProject();
  try {
    const dest = await ensureAgentWorktree(project.repo, "Theory");
    await commitIn(dest, "bound.md", "the bound\n", "state the bound");
    assert.equal(
      await mergeWorkerBranch(project.repo, "Theory"),
      "Merged agent/theory and removed its worktree.",
    );
    assert.equal(await readFile(path.join(project.dir, "bound.md"), "utf8"), "the bound\n");
    assert.equal(await present(dest), false);
    assert.equal((await branches(project.repo)).includes("agent/theory"), false);
    assert.equal(await mergeWorkerBranch(project.repo, "Theory"), "agent/theory is already gone.");
  } finally {
    await project.cleanup();
  }
});

test("merge works when the project git dir is .lilac/git", async () => {
  const project = await tempIsolated();
  try {
    const dest = await ensureAgentWorktree(project.repo, "Numerics");
    await commitIn(dest, "step.md", "semi-implicit\n", "the step");
    await mergeWorkerBranch(project.repo, "Numerics");
    assert.equal(await readFile(path.join(project.dir, "step.md"), "utf8"), "semi-implicit\n");
    assert.equal(await present(dest), false);
    assert.equal((await branches(project.repo)).includes("agent/numerics"), false);
  } finally {
    await project.cleanup();
  }
});

test("merge refuses a dirty worker or a dirty project checkout and does not start a merge", async () => {
  const project = await tempProject();
  try {
    const dest = await ensureAgentWorktree(project.repo, "Theory");
    await commitIn(dest, "bound.md", "the bound\n", "state the bound");
    await writeFile(path.join(dest, "scratch.txt"), "local\n");
    await assert.rejects(() => mergeWorkerBranch(project.repo, "Theory"), /uncommitted changes/);
    assert.equal(await present(path.join(dest, "scratch.txt")), true);
    assert.equal(await present(path.join(project.dir, "bound.md")), false);

    await rm(path.join(dest, "scratch.txt"));
    await writeFile(path.join(project.dir, "scratch.txt"), "main\n");
    await assert.rejects(() => mergeWorkerBranch(project.repo, "Theory"), /project checkout has uncommitted/);
    assert.equal(await merging(project.repo), false);
    assert.equal((await branches(project.repo)).includes("agent/theory"), true);
  } finally {
    await project.cleanup();
  }
});

test("a conflicted merge is aborted and both sides stay", async () => {
  const project = await tempProject();
  try {
    const dest = await ensureAgentWorktree(project.repo, "Reviewer");
    await writeFile(path.join(project.dir, "both.txt"), "left\n");
    await runGit(project.repo, ["add", "--", "both.txt"]);
    await runGit(project.repo, ["commit", "-q", "-m", "left"]);
    await commitIn(dest, "both.txt", "right\n", "right");
    await assert.rejects(() => mergeWorkerBranch(project.repo, "Reviewer"), /stopped/);
    assert.equal(await merging(project.repo), false);
    assert.equal(await readFile(path.join(project.dir, "both.txt"), "utf8"), "left\n");
    assert.equal(await readFile(path.join(dest, "both.txt"), "utf8"), "right\n");
    assert.equal((await branches(project.repo)).includes("agent/reviewer"), true);
  } finally {
    await project.cleanup();
  }
});

test("discard keeps unmerged work unless --force, and removes a merged checkout without it", async () => {
  const project = await tempProject();
  try {
    const dest = await ensureAgentWorktree(project.repo, "Theory");
    await commitIn(dest, "bound.md", "the bound\n", "state the bound");
    await assert.rejects(() => discardWorkerBranch(project.repo, "Theory"), /not merged/);
    assert.equal(await present(dest), true);
    assert.equal((await branches(project.repo)).includes("agent/theory"), true);
    assert.equal(await present(path.join(project.dir, "bound.md")), false);

    assert.equal(await discardWorkerBranch(project.repo, "Theory", true), "Discarded agent/theory.");
    assert.equal(await present(dest), false);
    assert.equal((await branches(project.repo)).includes("agent/theory"), false);
    assert.equal(await present(path.join(project.dir, "bound.md")), false);
    assert.equal(await discardWorkerBranch(project.repo, "Theory", true), "agent/theory is already gone.");

    const again = await ensureAgentWorktree(project.repo, "Theory");
    await commitIn(again, "note.md", "done\n", "done");
    await runGit(project.repo, ["merge", "--no-edit", "agent/theory"]);
    assert.equal(await discardWorkerBranch(project.repo, "Theory"), "Removed merged agent/theory.");
    assert.equal(await present(again), false);
    assert.equal(await readFile(path.join(project.dir, "note.md"), "utf8"), "done\n");
  } finally {
    await project.cleanup();
  }
});

test("prune drops clean checkouts already on HEAD and leaves dirty, unmerged, and research worktrees", async () => {
  const project = await tempProject();
  try {
    const idle = await ensureAgentWorktree(project.repo, "Lead");
    const theory = await ensureAgentWorktree(project.repo, "Theory");
    await commitIn(theory, "bound.md", "the bound\n", "state the bound");
    await runGit(project.repo, ["merge", "--no-edit", "agent/theory"]);
    const numerics = await ensureAgentWorktree(project.repo, "Numerics");
    await commitIn(numerics, "step.md", "step\n", "step");
    const reviewer = await ensureAgentWorktree(project.repo, "Reviewer");
    await writeFile(path.join(reviewer, "wip.txt"), "wip\n");
    const scribe = await ensureAgentWorktree(project.repo, "Scribe");
    await commitIn(scribe, "scribe.md", "s\n", "s");
    await runGit(project.repo, ["merge", "--no-edit", "agent/scribe"]);
    await mkdir(path.join(scribe, ".lilac", "outputs"), { recursive: true });
    await writeFile(path.join(scribe, ".lilac", "outputs", "plot.txt"), "plot\n");
    const research = path.join(project.dir, ".lilac", "worktrees", "retry");
    await addWorktree(project.repo, research, "exp/envelope/retry", "main");

    const removed = await pruneAgentWorktrees(project.repo);
    assert.deepEqual(removed.sort(), ["lead", "theory"]);
    assert.equal(await present(idle), false);
    assert.equal(await present(theory), false);
    assert.equal((await branches(project.repo)).includes("agent/theory"), false);
    assert.equal((await branches(project.repo)).includes("agent/lead"), false);
    assert.equal(await present(numerics), true);
    assert.equal(await readFile(path.join(numerics, "step.md"), "utf8"), "step\n");
    assert.equal((await branches(project.repo)).includes("agent/numerics"), true);
    assert.equal(await present(path.join(reviewer, "wip.txt")), true);
    assert.equal(await present(path.join(scribe, ".lilac", "outputs", "plot.txt")), true);
    assert.equal((await branches(project.repo)).includes("agent/scribe"), true);
    assert.equal(await present(research), true);
    assert.equal((await branches(project.repo)).includes("exp/envelope/retry"), true);

    const gone = await ensureAgentWorktree(project.repo, "Gone");
    await rm(gone, { recursive: true, force: true });
    const unmerged = await ensureAgentWorktree(project.repo, "Kept");
    await commitIn(unmerged, "keep.md", "keep\n", "keep");
    await rm(unmerged, { recursive: true, force: true });
    const again = await pruneAgentWorktrees(project.repo);
    assert.deepEqual(again, ["gone"]);
    assert.equal((await branches(project.repo)).includes("agent/gone"), false);
    assert.equal((await branches(project.repo)).includes("agent/kept"), true);
    assert.deepEqual(await pruneAgentWorktrees(project.repo), []);

    const recreated = await ensureAgentWorktree(project.repo, "Lead");
    assert.equal(
      await realpath(recreated),
      path.join(await realpath(project.dir), ".lilac", "worktrees", "agents", "lead"),
    );
  } finally {
    await project.cleanup();
  }
});

test("lilac worktrees merge and discard --force do what the commands say", async () => {
  const project = await tempProject();
  try {
    const cli = fileURLToPath(new URL("../cli.ts", import.meta.url));
    const tsx = fileURLToPath(new URL("../../node_modules/.bin/tsx", import.meta.url));
    const run = (args: string[]) =>
      exec(tsx, [cli, "worktrees", ...args, "--project", project.dir], { env: process.env });

    const dest = await ensureAgentWorktree(project.repo, "Theory");
    await commitIn(dest, "bound.md", "the bound\n", "state the bound");
    const refused = await run(["discard", "Theory"]).then(
      () => assert.fail("discard should refuse"),
      (error: { code?: number; stderr?: string }) => error,
    );
    assert.equal(refused.code, 1);
    assert.match(refused.stderr ?? "", /not merged/);
    assert.equal(await present(dest), true);

    const merged = await run(["merge", "Theory"]);
    assert.match(merged.stdout, /Merged agent\/theory/);
    assert.equal(await readFile(path.join(project.dir, "bound.md"), "utf8"), "the bound\n");

    const other = await ensureAgentWorktree(project.repo, "Numerics");
    await commitIn(other, "drop.md", "drop\n", "drop");
    const dropped = await run(["discard", "Numerics", "--force"]);
    assert.match(dropped.stdout, /Discarded agent\/numerics/);
    assert.equal(await present(other), false);
    assert.equal(await present(path.join(project.dir, "drop.md")), false);

    await ensureAgentWorktree(project.repo, "Reviewer");
    const pruned = await run(["prune"]);
    assert.match(pruned.stdout, /reviewer/);
    assert.equal((await branches(project.repo)).includes("agent/reviewer"), false);
  } finally {
    await project.cleanup();
  }
});

test("a branch made on another machine reaches the lead through the git remote", async () => {
  // Mac holds the project; the cluster clones it from the shared remote.
  const mac = await tempProject();
  const remote = await mkdtemp(path.join(tmpdir(), "lilac-wt-remote-"));
  const clone = path.join(await mkdtemp(path.join(tmpdir(), "lilac-wt-cluster-")), "proj");
  try {
    await exec("git", ["init", "-q", "--bare", "-b", "main", remote]);
    await runGit(mac.repo, ["remote", "add", "origin", remote]);
    await runGit(mac.repo, ["push", "-q", "origin", "main"]);
    await exec("git", ["clone", "-q", remote, clone]);
    const cluster = await openRepo(clone);
    await ensureGitignore(cluster);

    // Nothing pushed yet: the lead's fetch skips the agent instead of failing.
    await fetchAgentBranches(mac.repo, ["Theory"]);
    assert.equal((await branches(mac.repo)).includes("agent/theory"), false);

    // Theory works on the cluster, and its branch is pushed after the turn.
    const dest = await ensureAgentWorktree(cluster, "Theory");
    await commitIn(dest, "bound.md", "the bound\n", "state the bound");
    await pushAgentBranch(cluster, "Theory");

    // Before the lead's next turn, Mac fetches it and merges as it would a local worker.
    await fetchAgentBranches(mac.repo, ["Theory"]);
    assert.match(await mergeWorkerBranch(mac.repo, "Theory"), /Merged agent\/theory/);
    assert.equal(await readFile(path.join(mac.dir, "bound.md"), "utf8"), "the bound\n");

    // A second round fast-forwards: the agent kept working after the merge.
    await commitIn(dest, "proof.md", "the proof\n", "write the proof");
    await pushAgentBranch(cluster, "Theory");
    await fetchAgentBranches(mac.repo, ["Theory"]);
    assert.match(await mergeWorkerBranch(mac.repo, "Theory"), /Merged agent\/theory/);
    assert.equal(await readFile(path.join(mac.dir, "proof.md"), "utf8"), "the proof\n");
  } finally {
    await mac.cleanup();
    await rm(remote, { recursive: true, force: true });
    await rm(path.dirname(clone), { recursive: true, force: true });
  }
});

test("without a git remote the branch cannot travel, and the notice says what to add", async () => {
  const project = await tempProject();
  try {
    await ensureAgentWorktree(project.repo, "Theory");
    await assert.rejects(pushAgentBranch(project.repo, "Theory"), /no git remote.*git remote add origin/);
    await assert.rejects(
      fetchAgentBranches(project.repo, ["Theory", "Gpu"]),
      /Theory, Gpu run on other machines/,
    );
    await fetchAgentBranches(project.repo, []);
  } finally {
    await project.cleanup();
  }
});
