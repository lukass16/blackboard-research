import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { test } from "node:test";
import { commitSubject, formatCommit, parseCommit, SUBJECT_MAX } from "./commit.js";

// `git interpret-trailers` reads the message on stdin.
function gitTrailers(message: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile("git", ["interpret-trailers", "--parse"], (error, stdout, stderr) => {
      if (error) reject(new Error(stderr.trim() || error.message));
      else resolve(stdout);
    });
    child.stdin?.end(message);
  });
}

test("a commit is a subject plus trailers, in a fixed order", async () => {
  const message = formatCommit({
    subject: "Turn: Fit gamma.",
    question: "how-does-gamma-shape-the-envelope",
    task: "trace-the-envelope",
    finding: "damping-sets-the-envelope",
    agent: "echo",
    session: "sess-1",
    run: "run-1",
    status: "done",
  });
  assert.equal(
    message,
    [
      "Turn: Fit gamma.",
      "",
      "Question: how-does-gamma-shape-the-envelope",
      "Task: trace-the-envelope",
      "Finding: damping-sets-the-envelope",
      "Agent: echo",
      "Session: sess-1",
      "Run: run-1",
      "Status: done",
      "",
    ].join("\n"),
  );

  const parsed = parseCommit(message);
  assert.equal(parsed.subject, "Turn: Fit gamma.");
  const stdout = await gitTrailers(message);
  const fromGit: Record<string, string> = {};
  for (const line of stdout.trim().split("\n")) {
    const split = line.indexOf(":");
    fromGit[line.slice(0, split)] = line.slice(split + 1).trim();
  }
  assert.deepEqual(fromGit, parsed.trailers);
});

test("trailers that do not apply are left out, and the subject stays short", () => {
  const message = formatCommit({
    subject: commitSubject("Question: ", "How does damping shape the envelope?"),
    question: "how-does-damping-shape-the-envelope",
    status: "open",
  });
  const parsed = parseCommit(message);
  assert.equal(parsed.subject, "Question: How does damping shape the envelope?");
  assert.deepEqual(Object.keys(parsed.trailers), ["Question", "Status"]);
  assert.equal(commitSubject("Turn: ", "word ".repeat(40)).length, SUBJECT_MAX);
});
