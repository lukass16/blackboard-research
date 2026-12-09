import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { access, cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { openProject } from "../project.js";
import { openResearch, type Research } from "./tree.js";

const welcome = fileURLToPath(new URL("../../../examples/welcome/", import.meta.url));

const exec = promisify(execFile);

async function withRepo(run: (dir: string, research: Research) => Promise<void>) {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-research-"));
  const research = await openResearch(dir);
  try {
    await run(dir, research);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("two question branches rebuild from git, and a large output stays out of history", async () => {
  await withRepo(async (dir, research) => {
    const damping = await research.ensureQuestion("damping-envelope", "How does damping shape the envelope?");
    await research.addTask(damping.id, "Measure the envelope at t = 2.", { id: "measure-envelope" });
    const found = await research.addFinding("measure-envelope", "Gamma sets the envelope. Omega does not.", {
      id: "gamma-sets-the-envelope",
    });

    const peaks = await research.ensureQuestion("frequency-peaks", "Does frequency move the peaks?");
    await research.addTask(peaks.id, "Hold gamma and sweep omega.", { id: "sweep-omega" });

    // The other question's record is not in this checkout. The API still reads it from git.
    await assert.rejects(() => readFile(path.join(dir, ".lilac/research/questions/damping-envelope.md")));
    const again = await openResearch(dir);
    const ids = (await again.listQuestions()).map((question) => question.id);
    assert.deepEqual(ids, ["damping-envelope", "frequency-peaks"]);

    const detail = await again.getQuestion("damping-envelope");
    assert.equal(detail.question.summary, "How does damping shape the envelope?");
    assert.equal(detail.question.branch, "q/damping-envelope");
    assert.equal(detail.tasks.length, 1);
    assert.equal(detail.tasks[0]?.task.id, "measure-envelope");
    assert.equal(detail.tasks[0]?.task.status, "done");
    assert.equal(detail.tasks[0]?.findings[0]?.id, found.id);
    assert.equal(detail.tasks[0]?.findings[0]?.summary, "Gamma sets the envelope. Omega does not.");

    const dampingLog = await again.history("damping-envelope");
    assert.ok(dampingLog.some((commit) => commit.task === "measure-envelope" && commit.status === "open"));
    assert.ok(
      dampingLog.some(
        (commit) => commit.finding === "gamma-sets-the-envelope" && commit.status === "proposed",
      ),
    );
    const peaksLog = await again.history("frequency-peaks");
    assert.ok(peaksLog.some((commit) => commit.task === "sweep-omega"));
    assert.equal(dampingLog[0]?.question, "damping-envelope");

    const hash = await again.storeOutput(Buffer.from("x".repeat(4096)));
    await again.commitTurn({
      agent: "echo",
      sessionId: "sess-sweep",
      prompt: "store the sweep",
      stopReason: "end_turn",
    });
    await access(path.join(dir, ".lilac", "outputs", hash));
    const { stdout: tracked } = await exec("git", ["-C", dir, "ls-files"]);
    assert.equal(tracked.includes(".lilac/outputs"), false);
    const { stdout: objects } = await exec("git", ["-C", dir, "rev-list", "--all", "--objects"]);
    assert.equal(objects.includes(".lilac/outputs"), false);
    assert.equal(objects.includes(hash), false);

    const worktree = await again.addWorktree("damping-envelope", "retry");
    // macOS reports /var for a temp dir whose real path is /private/var.
    assert.equal(await realpath(worktree), path.join(await realpath(dir), ".lilac", "worktrees", "retry"));
    const { stdout: worktrees } = await exec("git", ["-C", dir, "worktree", "list"]);
    assert.equal(worktrees.includes(".lilac/worktrees/retry"), true);
    assert.equal((await again.listQuestions()).length, 2);

    await again.abandonQuestion("frequency-peaks");
    const { stdout: branch } = await exec("git", ["-C", dir, "branch", "--list", "q/frequency-peaks"]);
    assert.match(branch, /q\/frequency-peaks/);
    const { stdout: tag } = await exec("git", ["-C", dir, "tag", "--list", "abandoned/frequency-peaks"]);
    assert.equal(tag.trim(), "abandoned/frequency-peaks");
    assert.equal((await again.getQuestion("frequency-peaks")).question.status, "abandoned");

    const project = await openProject(dir);
    try {
      assert.deepEqual(await project.listNotes(), []);
    } finally {
      project.close();
    }
  });
});

test("a project inside another repo gets its own question branch", async () => {
  // Under the lilac repo, the way examples/welcome is. History must not land in the parent.
  const dir = await mkdtemp(path.join(fileURLToPath(new URL("../../..", import.meta.url)), "tmp-lilac-"));
  await cp(path.join(welcome, ".lilac"), path.join(dir, ".lilac"), { recursive: true });
  await writeFile(path.join(dir, "oscillator.md"), "# Oscillator\n");
  try {
    const research = await openResearch(dir);
    const questions = await research.listQuestions();
    assert.deepEqual(
      questions.map((question) => question.id),
      ["how-does-gamma-shape-the-envelope"],
    );
    const detail = await research.getQuestion("how-does-gamma-shape-the-envelope");
    // The question file lists tasks in its own order. getQuestion follows that, not the folder.
    assert.deepEqual(
      detail.tasks.map((entry) => entry.task.id),
      ["trace-the-envelope", "hold-the-frequency"],
    );
    assert.equal(detail.tasks[0]?.findings[0]?.id, "damping-sets-the-envelope");
    assert.equal(detail.tasks[1]?.findings.length, 0);
    const history = await research.history("how-does-gamma-shape-the-envelope");
    assert.equal(history[0]?.question, "how-does-gamma-shape-the-envelope");
    assert.match(history[0]?.subject ?? "", /^Question: /);

    // A gitfile, not a second copy of the parent repo. Question branches stay in `.lilac/git`.
    assert.equal(await readFile(path.join(dir, ".git"), "utf8"), "gitdir: .lilac/git\n");
    const parent = fileURLToPath(new URL("../../..", import.meta.url));
    const parentBranches = (await exec("git", ["-C", parent, "branch", "--list", "q/*"])).stdout;
    assert.equal(parentBranches.includes("how-does-gamma-shape-the-envelope"), false);
    const project = await openProject(dir);
    try {
      assert.deepEqual(await project.listNotes(), ["oscillator.md"]);
    } finally {
      project.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the graph lists tasks and findings, and reads an unmerged tagged branch as abandoned", async () => {
  await withRepo(async (dir, research) => {
    await research.ensureQuestion("which-loss", "Which loss trains the trap?");
    await research.addTask("which-loss", "Train with the trace loss.", { id: "trace-loss" });
    await research.addTask("which-loss", "Train with the HG loss.", { id: "hg-loss" });
    await research.addFinding("hg-loss", "HG reaches 99% fidelity.", { id: "hg-fidelity" });
    await research.ensureQuestion("noise", "Is the trap robust to noise?");
    await research.ensureQuestion("third-mode", "Does a third mode help?");

    // Tagged by hand, with no `abandoned` record: the unmerged tag alone makes it abandoned.
    await exec("git", ["-C", dir, "tag", "abandoned/noise", "q/noise"]);
    await research.abandonQuestion("third-mode");

    const { questions } = await research.readGraph();
    const byId = new Map(questions.map((entry) => [entry.question.id, entry]));
    assert.deepEqual([...byId.keys()], ["noise", "third-mode", "which-loss"]);

    const loss = byId.get("which-loss");
    assert.equal(loss?.abandoned, false);
    assert.deepEqual(
      loss?.tasks.map((entry) => [entry.task.id, entry.findings.map((finding) => finding.id)]),
      [
        ["trace-loss", []],
        ["hg-loss", ["hg-fidelity"]],
      ],
    );
    assert.equal(byId.get("noise")?.abandoned, true);
    // The plain list reads the same rule, so the question list agrees with the graph.
    const listed = new Map((await research.listQuestions()).map((entry) => [entry.id, entry.status]));
    assert.deepEqual(
      [...listed],
      [
        ["noise", "abandoned"],
        ["third-mode", "abandoned"],
        ["which-loss", "open"],
      ],
    );
    assert.equal(byId.get("third-mode")?.abandoned, true);

    // Merging the tagged branch into the base makes the question live again.
    await exec("git", ["-C", dir, "checkout", "-q", "main"]);
    await exec("git", ["-C", dir, "merge", "-q", "--no-edit", "q/noise"]);
    const merged = await research.readGraph();
    assert.equal(merged.questions.find((entry) => entry.question.id === "noise")?.abandoned, false);
  });
});

test("ensureQuestion makes the branch once and returns the same question after", async () => {
  await withRepo(async (_dir, research) => {
    const made = await research.ensureQuestion("noise", "Is the trap robust to noise?");
    const again = await research.ensureQuestion("noise", "A different sentence?");
    assert.deepEqual(again, made);
    assert.equal(made.branch, "q/noise");
    assert.equal((await research.history("noise")).length, 1);
    await assert.rejects(research.ensureQuestion("Not An Id", "Is the trap robust?"), /Bad id/);
  });
});

test("every branch switch runs inside `exclusive`, and nothing else does", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-research-"));
  const branch = async () =>
    (await exec("git", ["-C", dir, "rev-parse", "--abbrev-ref", "HEAD"])).stdout.trim();
  const switches: string[] = [];
  try {
    const research = await openResearch(dir, {
      exclusive: async (switchBranch) => {
        const from = await branch();
        const result = await switchBranch();
        switches.push(`${from} > ${await branch()}`);
        return result;
      },
    });
    const base = await branch();
    await research.ensureQuestion("noise", "Is the trap robust to noise?");
    await research.ensureQuestion("third-mode", "Does a third mode help?");
    await research.addTask("noise", "Add shot noise.", { id: "shot-noise" });
    // Already on the branch: no switch, so nothing to wait for.
    await research.addFinding("shot-noise", "The trap holds up to 2% noise.");
    await research.listQuestions();
    assert.deepEqual(switches, [`${base} > q/noise`, "q/noise > q/third-mode", "q/third-mode > q/noise"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a turn commit never tracks the chat or per-machine files", async () => {
  await withRepo(async (dir, research) => {
    await mkdir(path.join(dir, ".lilac", "dreams"), { recursive: true });
    await writeFile(path.join(dir, ".lilac/channel.jsonl"), '{"id":"1"}\n');
    await writeFile(path.join(dir, ".lilac/permissions.json"), "{}");
    await writeFile(path.join(dir, ".lilac/spend.json"), "{}");
    await writeFile(path.join(dir, ".lilac/dreams/state.json"), "{}");
    await research.ensureQuestion("noise", "Is the trap robust to noise?");
    const tracked = (await exec("git", ["ls-files", ".lilac"], { cwd: dir })).stdout.split("\n");
    assert.deepEqual(
      tracked.filter((file) => /channel|permissions|spend|dreams/.test(file)),
      [],
    );
  });
});

test("a project that committed the chat stops tracking it and keeps the file, also across an old branch", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-research-"));
  const git = (...args: string[]) =>
    exec("git", ["-c", "user.email=a@b", "-c", "user.name=a", ...args], { cwd: dir });
  try {
    await git("init", "-q", "-b", "main");
    await mkdir(path.join(dir, ".lilac", "dreams"), { recursive: true });
    await writeFile(path.join(dir, ".lilac/channel.jsonl"), '{"id":"1"}\n');
    await writeFile(path.join(dir, ".lilac/dreams/state.json"), "{}");
    await git("add", "-A");
    await git("commit", "-q", "-m", "old project");
    // An old question branch still has the chat as it was then.
    await git("branch", "q/old");

    await writeFile(path.join(dir, ".lilac/channel.jsonl"), '{"id":"1"}\n{"id":"2"}\n');
    const research = await openResearch(dir);
    assert.equal(
      (await exec("git", ["ls-files", ".lilac/channel.jsonl", ".lilac/dreams"], { cwd: dir })).stdout,
      "",
    );
    assert.equal(await readFile(path.join(dir, ".lilac/channel.jsonl"), "utf8"), '{"id":"1"}\n{"id":"2"}\n');
    assert.match((await git("log", "-1", "--format=%s")).stdout, /Stop tracking/);

    // Opening again has nothing left to untrack.
    await openResearch(dir);
    assert.equal((await git("rev-list", "--count", "HEAD")).stdout.trim(), "2");

    // Moving onto the old branch must not swap the live chat for its older copy.
    await assert.rejects(research.addTask("old", "Look at the old chat."));
    assert.equal((await git("branch", "--show-current")).stdout.trim(), "q/old");
    assert.equal(await readFile(path.join(dir, ".lilac/channel.jsonl"), "utf8"), '{"id":"1"}\n{"id":"2"}\n');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
