import assert from "node:assert/strict";
import { test } from "node:test";
import type { GraphQuestion } from "@lilac/core/protocol";
import { layoutGraph, wrap } from "./graph-layout.js";

function question(id: string, tasks: Array<[string, string[]]>, abandoned = false): GraphQuestion {
  return {
    abandoned,
    question: {
      id,
      summary: `Question ${id}?`,
      status: "open",
      branch: `q/${id}`,
      tasks: [],
      related: [],
      derived: [],
    },
    tasks: tasks.map(([task, findings]) => ({
      task: { id: task, question: id, summary: `Task ${task}`, status: "done", findings },
      findings: findings.map((finding) => ({
        id: finding,
        question: id,
        task,
        summary: `Finding ${finding}`,
        status: "proposed",
      })),
    })),
  };
}

test("a question with two tasks and two findings is a tree: project, question, tasks, findings", () => {
  const { nodes, edges } = layoutGraph(
    [
      question("trap", [
        ["trace", ["a"]],
        ["hg", ["b"]],
      ]),
    ],
    "demo",
  );
  const of = (kind: string) => nodes.filter((node) => node.kind === kind);
  assert.deepEqual(
    ["root", "question", "task", "finding"].map((kind) => of(kind).length),
    [1, 1, 2, 2],
  );
  assert.equal(of("root")[0]?.lines[0], "demo");
  assert.equal(edges.length, 5);
  // Each level sits lower than the last, and a parent hangs over the middle of its children.
  const [root, q, [t1, t2], [f1, f2]] = [of("root")[0], of("question")[0], of("task"), of("finding")];
  assert.ok((root?.y ?? 0) < (q?.y ?? 0) && (q?.y ?? 0) < (t1?.y ?? 0) && (t1?.y ?? 0) < (f1?.y ?? 0));
  assert.equal(t1?.x, f1?.x);
  assert.equal(t2?.x, f2?.x);
  assert.equal(q?.x, ((t1?.x ?? 0) + (t2?.x ?? 0)) / 2);
  assert.equal(root?.x, q?.x);
});

test("questions sit side by side without overlap, and abandoned carries to every node", () => {
  const { nodes } = layoutGraph([question("one", [["t", ["f"]]]), question("two", [["u", []]], true)]);
  const one = nodes.filter((node) => node.question === "one");
  const two = nodes.filter((node) => node.question === "two");
  assert.ok(Math.min(...two.map((node) => node.x)) > Math.max(...one.map((node) => node.x)));
  assert.ok(two.every((node) => node.abandoned));
  assert.ok(one.every((node) => !node.abandoned));
});

test("labels wrap to two short lines and end in an ellipsis", () => {
  assert.deepEqual(wrap("Short"), ["Short"]);
  const lines = wrap("Can the fiber trap be trained to act as a 2-mode identity under a fixed budget?");
  assert.equal(lines.length, 2);
  assert.ok(lines.every((line) => line.length <= 20));
  assert.ok(lines[1]?.endsWith("…"));
});
