import assert from "node:assert/strict";
import { test } from "node:test";
import type { TrackedTask, TrackedTaskProposal } from "@lilac/core/protocol";
import { addPlace, openBelow, proposalPlaces, taskRows, tasksOfAgent } from "./tasks";

const task = (code: string, patch: Partial<TrackedTask> = {}): TrackedTask => ({
  code,
  kind: "goal",
  text: `Text of ${code}`,
  agents: [],
  createdAt: 0,
  reports: [],
  ...patch,
});

const tasks = [
  task("ship", { agents: ["Theory"] }),
  task("docs", { parent: "ship", completedAt: 5, outcome: "Done" }),
  task("site", { parent: "ship", kind: "question" }),
  task("guide", { parent: "docs", completedAt: 6 }),
  task("paper"),
  task("loss", { parent: "site", agents: ["Theory", "Numerics"] }),
];

test("the open view nests open tasks under their parent, roots oldest first", () => {
  assert.deepEqual(
    taskRows(tasks, ["Theory"], false).map(({ task: { code }, depth, status }) => [code, depth, status]),
    [
      ["ship", 0, "active"],
      ["site", 1, "idle"],
      ["loss", 2, "active"],
      ["paper", 0, "idle"],
    ],
  );
});

test("the archive nests complete tasks, and a complete task under an open parent is a root", () => {
  assert.deepEqual(
    taskRows(tasks, [], true).map(({ task: { code }, depth, status }) => [code, depth, status]),
    [
      ["docs", 0, "complete"],
      ["guide", 1, "complete"],
    ],
  );
});

test("open tasks below a task are found at any depth, and complete ones are skipped", () => {
  assert.deepEqual(
    openBelow(tasks, "ship").map(({ code }) => code),
    ["site", "loss"],
  );
  assert.deepEqual(openBelow(tasks, "paper"), []);
});

test("the agent view lists only the open tasks the agent is on", () => {
  assert.deepEqual(
    tasksOfAgent([...tasks, task("old", { agents: ["Theory"], completedAt: 9 })], "Theory").map(
      ({ code }) => code,
    ),
    ["ship", "loss"],
  );
  assert.deepEqual(tasksOfAgent(tasks, "Reviewer"), []);
});

test("a new task lands after the last row under its parent, or after the last root", () => {
  const rows = taskRows(tasks, [], false);
  assert.deepEqual(addPlace(rows, "ship"), { after: 2, depth: 1 });
  assert.deepEqual(addPlace(rows, "site"), { after: 2, depth: 2 });
  assert.deepEqual(addPlace(rows, "paper"), { after: 3, depth: 1 });
  assert.deepEqual(addPlace(rows), { after: 3, depth: 0 });
  assert.deepEqual(addPlace([]), { after: -1, depth: 0 });
});

test("a new proposal shows where it would land, deeper first at one place, then oldest first", () => {
  const rows = taskRows(tasks, [], false);
  const proposal = (id: string, at: number, parent?: string): TrackedTaskProposal => ({
    id,
    at,
    by: "Theory",
    type: "new",
    kind: "goal",
    code: id,
    text: `Text of ${id}`,
    ...(parent ? { parent } : {}),
  });
  const done: TrackedTaskProposal = {
    id: "d1",
    at: 1,
    by: "Theory",
    type: "done",
    code: "ship",
    outcome: "Done.",
  };
  assert.deepEqual(
    proposalPlaces(rows, [
      proposal("root-late", 5),
      done,
      proposal("under-ship", 4, "ship"),
      proposal("under-loss", 3, "loss"),
      proposal("root-early", 2),
      proposal("under-gone", 6, "docs"),
    ]).map(({ proposal: { id }, after, depth }) => [id, after, depth]),
    [
      ["under-loss", 2, 3],
      ["under-ship", 2, 1],
      ["root-early", 3, 0],
      ["root-late", 3, 0],
      ["under-gone", 3, 0],
    ],
  );
});
