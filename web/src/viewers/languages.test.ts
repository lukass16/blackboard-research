import assert from "node:assert/strict";
import { test } from "node:test";
import { highlightSpans, MAX_HIGHLIGHT_CHARS } from "./languages.js";

const python = 'def greet(name):\n    return "hi"  # done\n';

test("python coloring keeps the source and marks keywords, strings, comments, and the function", async () => {
  const spans = await highlightSpans(python, "python");
  assert.ok(spans);
  assert.equal(spans.map((span) => span.text).join(""), python);
  const text = (className: string) =>
    spans.filter((span) => span.className.split(" ").includes(className)).map((span) => span.text);
  assert.deepEqual(text("tok-keyword"), ["def", "return"]);
  assert.deepEqual(text("tok-string"), ['"hi"']);
  assert.deepEqual(text("tok-comment"), ["# done"]);
  assert.ok(text("tok-definition").includes("greet"));
});

test("typescript, shell, and markdown fences color, and an unknown or huge fence stays plain", async () => {
  const ts = await highlightSpans("export const n = 1;", "ts");
  assert.equal(ts?.map((span) => span.text).join(""), "export const n = 1;");
  assert.ok(ts?.some((span) => span.text === "export" && span.className === "tok-keyword"));
  assert.ok(ts?.some((span) => span.text === "1" && span.className === "tok-number"));

  const shell = await highlightSpans('echo "hi" # c\n', "bash");
  assert.ok(shell?.some((span) => span.className === "tok-string" && span.text.includes("hi")));
  assert.ok(shell?.some((span) => span.className === "tok-comment"));

  const markdown = await highlightSpans("# Title\n", "markdown");
  assert.equal(markdown?.map((span) => span.text).join(""), "# Title\n");
  assert.ok(markdown?.some((span) => span.className.includes("tok-heading") && span.text.includes("Title")));

  assert.equal(await highlightSpans("def f(): pass", "brainfuck"), null);
  assert.equal(await highlightSpans("def f(): pass", undefined), null);
  assert.equal(await highlightSpans("x".repeat(MAX_HIGHLIGHT_CHARS + 1), "python"), null);
});
