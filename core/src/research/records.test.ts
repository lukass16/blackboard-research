import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { openProject } from "../project.js";
import {
  readFinding,
  readQuestion,
  readTask,
  slug,
  writeFinding,
  writeQuestion,
  writeTask,
} from "./records.js";

const welcome = fileURLToPath(new URL("../../../examples/welcome/", import.meta.url));

test("a question, task, and finding round-trip", () => {
  const question = writeQuestion({
    id: "how-does-damping-shape-the-envelope",
    summary: "How does damping shape the envelope?",
    status: "open",
    branch: "q/how-does-damping-shape-the-envelope",
    tasks: ["fit-gamma"],
    related: ["where-the-peaks-sit"],
    derived: [],
  });
  const task = writeTask({
    id: "fit-gamma",
    question: "how-does-damping-shape-the-envelope",
    summary: "Fit gamma so the envelope hits the target.",
    status: "done",
    findings: ["damping-sets-the-amplitude"],
  });
  const finding = writeFinding({
    id: "damping-sets-the-amplitude",
    question: "how-does-damping-shape-the-envelope",
    task: "fit-gamma",
    summary: "Gamma sets the amplitude. Omega does not.",
    status: "proposed",
  });

  assert.deepEqual(readQuestion(question), readQuestion(writeQuestion(readQuestion(question))));
  assert.deepEqual(readTask(task), readTask(writeTask(readTask(task))));
  assert.deepEqual(readFinding(finding), readFinding(writeFinding(readFinding(finding))));
  assert.equal(readQuestion(question).tasks[0], readTask(task).id);
  assert.equal(readTask(task).findings[0], readFinding(finding).id);
  assert.equal(readFinding(finding).question, readQuestion(question).id);
});

test("the welcome seed links one question to two tasks and a finding", async () => {
  const root = path.join(welcome, ".lilac", "research");
  const questionText = await readFile(
    path.join(root, "questions/how-does-gamma-shape-the-envelope.md"),
    "utf8",
  );
  const envelope = await readFile(path.join(root, "tasks/trace-the-envelope.md"), "utf8");
  const frequency = await readFile(path.join(root, "tasks/hold-the-frequency.md"), "utf8");
  const findingText = await readFile(path.join(root, "findings/damping-sets-the-envelope.md"), "utf8");

  // The bytes on disk are the format the writer emits, so a hand edit can be diffed.
  const question = readQuestion(questionText);
  const trace = readTask(envelope);
  const hold = readTask(frequency);
  const finding = readFinding(findingText);
  assert.equal(writeQuestion(question), questionText);
  assert.equal(writeTask(trace), envelope);
  assert.equal(writeTask(hold), frequency);
  assert.equal(writeFinding(finding), findingText);

  assert.deepEqual(question.tasks, ["trace-the-envelope", "hold-the-frequency"]);
  assert.deepEqual(question.related, []);
  assert.deepEqual(question.derived, []);
  assert.equal(question.branch, "q/how-does-gamma-shape-the-envelope");
  assert.equal(trace.status, "done");
  assert.deepEqual(trace.findings, ["damping-sets-the-envelope"]);
  assert.deepEqual(hold.findings, []);
  assert.equal(finding.task, trace.id);
  assert.equal(finding.question, question.id);
  assert.equal(slug(question.summary), "how-does-damping-shape-the-oscillator-envelope");
});

test("hidden records are not notes in the project tree", async () => {
  const project = await openProject(welcome);
  try {
    const notes = await project.listNotes();
    assert.ok(notes.includes("oscillator.md"));
    assert.ok(notes.every((note) => !note.split(path.sep).some((part) => part.startsWith("."))));
  } finally {
    project.close();
  }
});
