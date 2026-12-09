import assert from "node:assert/strict";
import { test } from "node:test";
import type { Run } from "@lilac/core/protocol";
import { parseRefs, shownInspect } from "./inspect";

const run = { id: "ab12", name: "xpm-trace-loss" } as Run;

test("notes, kind:id records, and run names become clickable references", () => {
  const segments = parseRefs("Wrote identity-2mode.md; see xpm-trace-loss and finding:f1.", [run]);
  assert.deepEqual(
    segments.map((segment) => ("target" in segment ? segment.target : segment.text)),
    [
      "Wrote ",
      { kind: "file", path: "identity-2mode.md" },
      "; see ",
      { kind: "run", id: "ab12" },
      " and ",
      { kind: "finding", id: "f1" },
      ".",
    ],
  );
});

test("research records and runs are not links until Experimental is on", () => {
  assert.equal(shownInspect({ kind: "file", path: "a.md" }, false), true);
  assert.equal(shownInspect({ kind: "run", id: "r" }, false), false);
  assert.equal(shownInspect({ kind: "question", id: "q" }, false), false);
  assert.equal(shownInspect({ kind: "finding", id: "f" }, false), false);
  assert.equal(shownInspect({ kind: "source", id: "s" }, false), false);
  assert.equal(shownInspect({ kind: "run", id: "r" }, true), true);
});

test("text with no references stays one plain segment", () => {
  assert.deepEqual(parseRefs("Nothing to see.", []), [{ text: "Nothing to see." }]);
});

test("project-relative paths are file links, and URLs and absolute paths stay plain", () => {
  const segments = parseRefs(
    "Edited src/fit.py and ./notes/a.py. See https://example.com/a.py and /etc/passwd.py. Version 3.14.",
    [],
  );
  assert.deepEqual(
    segments.map((segment) => ("target" in segment ? segment.target : segment.text)),
    [
      "Edited ",
      { kind: "file", path: "src/fit.py" },
      " and ",
      { kind: "file", path: "./notes/a.py" },
      ". See https://example.com/a.py and /etc/passwd.py. Version 3.14.",
    ],
  );
});

test("a #id links only when it names a known thread, so #175, a color, and a heading stay plain", () => {
  const texts = (input: string) =>
    parseRefs(input, [], ["damping", "step-size"]).map((segment) =>
      "target" in segment ? segment.target : segment.text,
    );
  assert.deepEqual(texts("See #damping and #step-size."), [
    "See ",
    { kind: "thread", id: "damping" },
    " and ",
    { kind: "thread", id: "step-size" },
    ".",
  ]);
  // Case does not matter, and the link keeps the thread's own id.
  assert.deepEqual(texts("#Damping"), [{ kind: "thread", id: "damping" }]);
  for (const plain of [
    "PR #175",
    "color #e6e6e6",
    "# Heading",
    "#unknown",
    "https://x.com/#damping",
    "a#damping",
  ])
    assert.deepEqual(texts(plain), [plain], plain);
  // A thread opens without Experimental, as a file does.
  assert.equal(shownInspect({ kind: "thread", id: "damping" }, false), true);
});
