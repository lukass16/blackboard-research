import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { openResearch } from "../research/tree.js";
import { openTasks, TASKS_FILE } from "./store.js";

/**
 * The forest file is tracked by git and rewritten by the core all the time, while the research layer
 * switches branches under it. These tests wire the two together the way `main.ts` does, on a real repo.
 */
async function withProject(run: (dir: string) => Promise<void>) {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-tasks-research-"));
  try {
    await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("switching question branches keeps the forest file as the core last wrote it", async () => {
  await withProject(async (dir) => {
    const tasks = await openTasks(dir, () => {});
    const research = await openResearch(dir, {
      carried: [TASKS_FILE],
      exclusive: (work) => tasks.exclusive(work),
    });
    const damping = await tasks.create({ kind: "question", text: "How does damping shape the envelope?" });
    const peaks = await tasks.create({ kind: "question", text: "Does frequency move the peaks?" });

    await research.ensureQuestion(damping.code, damping.text);
    await research.addTask(damping.code, "Measure the envelope at t = 2.");
    // The file changes on disk while the first question's branch is checked out.
    await tasks.report({ code: damping.code, text: "Measured the envelope.", agent: "Theory" });
    const written = await readFile(path.join(dir, TASKS_FILE), "utf8");

    // Switching to the second question must neither fail on the changed file nor roll it back.
    await research.ensureQuestion(peaks.code, peaks.text);
    await research.addTask(peaks.code, "Sweep omega.");
    assert.equal(await readFile(path.join(dir, TASKS_FILE), "utf8"), written);

    // A turn commit records the file on the branch. The next switch must still keep the latest copy.
    await research.commitTurn({ agent: "Theory", sessionId: "s1", prompt: "sweep" });
    await tasks.report({ code: peaks.code, text: "Swept omega.", agent: "Theory" });
    const latest = await readFile(path.join(dir, TASKS_FILE), "utf8");
    await research.addTask(damping.code, "Repeat at t = 4.");
    assert.equal(await readFile(path.join(dir, TASKS_FILE), "utf8"), latest);
  });
});

test("a branch that tracks the forest file does not roll it back or remove it on the way out", async () => {
  await withProject(async (dir) => {
    const tasks = await openTasks(dir, () => {});
    const research = await openResearch(dir, {
      carried: [TASKS_FILE],
      exclusive: (work) => tasks.exclusive(work),
    });
    const first = await tasks.create({ kind: "question", text: "How does damping shape the envelope?" });
    const second = await tasks.create({ kind: "question", text: "Does frequency move the peaks?" });
    const written = await readFile(path.join(dir, TASKS_FILE), "utf8");

    // The first branch's commit records the file, and the base branch does not have it.
    await research.ensureQuestion(first.code, first.text);
    await research.ensureQuestion(second.code, second.text);
    assert.equal(await readFile(path.join(dir, TASKS_FILE), "utf8"), written);
  });
});

test("a save asked for while a branch switch runs lands after it and is kept", async () => {
  await withProject(async (dir) => {
    const tasks = await openTasks(dir, () => {});
    const asked: Promise<unknown>[] = [];
    let code = "";
    const research = await openResearch(dir, {
      carried: [TASKS_FILE],
      // Wired as in `main.ts`, plus a report asked for at the start of every switch.
      exclusive: (work) =>
        tasks.exclusive(() => {
          if (code) asked.push(tasks.report({ code, text: `Report ${asked.length + 1}.`, agent: "Theory" }));
          return work();
        }),
    });
    const damping = await tasks.create({ kind: "question", text: "How does damping shape the envelope?" });
    const peaks = await tasks.create({ kind: "question", text: "Does frequency move the peaks?" });
    code = damping.code;

    await research.ensureQuestion(damping.code, damping.text);
    await research.commitTurn({ agent: "Theory", sessionId: "s1", prompt: "measure" });
    await research.ensureQuestion(peaks.code, peaks.text);
    await research.addTask(damping.code, "Measure the envelope at t = 2.");
    await Promise.all(asked);

    assert.equal(asked.length, 3);
    const saved = JSON.parse(await readFile(path.join(dir, TASKS_FILE), "utf8")) as { tasks: unknown };
    assert.deepEqual(saved.tasks, tasks.state().tasks);
    assert.deepEqual(
      tasks.get(damping.code)?.reports.map((report) => report.text),
      ["Report 1.", "Report 2.", "Report 3."],
    );
  });
});
