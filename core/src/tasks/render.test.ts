import assert from "node:assert/strict";
import { test } from "node:test";
import type { TrackedTask } from "../protocol.js";
import { renderArchive, renderOwnTasks, renderTask, renderTree } from "./render.js";
import { KIND_MODE } from "./report.js";

const at = Date.parse("2026-11-20T12:00:00Z");
const task = (patch: Partial<TrackedTask> & Pick<TrackedTask, "code" | "text">): TrackedTask => ({
  kind: "goal",
  agents: [],
  createdAt: at,
  reports: [],
  ...patch,
});

const tasks = [
  task({
    code: "release",
    text: "Ship the first release",
    agents: ["Theory"],
    metric: "time to install",
    reports: [{ at, agent: "Theory", text: "Tried a static site." }],
  }),
  task({ code: "docs", text: "Make the docs complete", parent: "release" }),
  task({
    code: "website",
    text: "Launch the website",
    parent: "release",
    completedAt: at + 86_400_000,
    outcome: "Live",
    reports: [{ at, text: "Picked a host." }],
  }),
  task({ code: "loss", kind: "question", text: "Which loss trains the trap?" }),
];

test("the tree lists open tasks nested, marks the reader's own, and counts the archive", () => {
  assert.equal(
    renderTree(tasks, ["Theory"], "Theory"),
    [
      "- Release [goal, active, agents: Theory] Ship the first release (optimize: time to install) Latest: Tried a static site. <- you are on this",
      "  - Docs [goal, idle] Make the docs complete",
      "- Loss [question, idle] Which loss trains the trap?",
      "1 complete task is in the archive: list_tasks with archive.",
    ].join("\n"),
  );
  assert.equal(renderTree([], []), "Nothing is open.");
});

test("one task shows the chain above it, what is below, every report, and the outcome", () => {
  assert.equal(
    renderTask(tasks, [], "release"),
    [
      "goal Release (idle): Ship the first release",
      "Mode: A goal means do the work: build it, check it against the metric, and report progress.",
      "Optimize: time to install",
      "Agents: Theory",
      "Below: Docs (goal, idle): Make the docs complete",
      "Below: Website (goal, complete): Launch the website",
      "2026-11-20 Theory: Tried a static site.",
    ].join("\n"),
  );
  assert.equal(
    renderTask(tasks, [], "website"),
    [
      "goal Website (complete): Launch the website",
      'Part of: Release "Ship the first release"',
      "2026-11-20 person: Picked a host.",
      "Completed 2026-11-21: Live",
    ].join("\n"),
  );
  assert.throws(() => renderTask(tasks, [], "nope"), /No task nope/);
});

test("the archive nests complete tasks, with dates, outcome, and reports", () => {
  assert.equal(
    renderArchive(tasks),
    [
      "- Website [goal] Launch the website",
      "  2026-11-20 to 2026-11-21",
      "  Outcome: Live",
      "  2026-11-20 person: Picked a host.",
    ].join("\n"),
  );
  assert.equal(renderArchive([tasks[0] as TrackedTask]), "The archive is empty.");
});

const report = [
  "## Answer",
  "The loss with the trap term trains it.",
  "It does so in every run.",
  "## What we found",
  "- The trap term is needed (finding:trap-term-needed).",
  "## How we tested it",
  "Two runs, with and without the term.",
  "## Sources",
  "- loss.py",
].join("\n");

test("a member reads how to work on each kind it holds: a goal is work, a question is research", () => {
  const own = (member: string) => renderOwnTasks(tasks, member);
  // Theory is on a goal only, so only the goal line follows the tree.
  assert.equal(
    own("Theory"),
    [
      "You are on these tasks:",
      "- Release [goal, active, agents: Theory] Ship the first release (optimize: time to install) Latest: Tried a static site.",
      KIND_MODE.goal,
    ].join("\n"),
  );
  const both = tasks.map((entry) => ({ ...entry, agents: ["Numerics"] }));
  const text = renderOwnTasks(both, "Numerics") ?? "";
  assert.ok(text.endsWith(`${KIND_MODE.goal}\n${KIND_MODE.question}`));
  assert.match(KIND_MODE.question, /research, not implementation.*write_report/);
  // A complete task is not work to do, and a member on nothing reads nothing.
  assert.equal(text.includes("Launch the website"), false);
  assert.equal(own("Reviewer"), undefined);
});

test("a question shows its mode and its research report in full, and the archive only the answer", () => {
  const question = task({
    code: "loss",
    kind: "question",
    text: "Which loss trains the trap?",
    researchReport: { at, agent: "Theory", text: report },
  });
  assert.equal(
    renderTask([question], [], "loss"),
    [
      "question Loss (idle): Which loss trains the trap?",
      `Mode: ${KIND_MODE.question}`,
      "Research report (2026-11-20, Theory):",
      report,
    ].join("\n"),
  );
  assert.equal(
    renderArchive([{ ...question, completedAt: at, outcome: "The trap loss." }]),
    [
      "- Loss [question] Which loss trains the trap?",
      "  2026-11-20 to 2026-11-20",
      "  Outcome: The trap loss.",
      "  Report: The loss with the trap term trains it. It does so in every run. (list_tasks with code Loss for the full report)",
    ].join("\n"),
  );
});
