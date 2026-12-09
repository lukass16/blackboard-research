import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { test } from "node:test";
import { joinNote, splitNote } from "@lilac/core/frontmatter";
import { MarkdownManager } from "@tiptap/markdown";
import { noteExtensions } from "./extensions";

// Opening and saving a note must never change it: parse the body and put the header back untouched.
const project = new URL("../../../examples/welcome/", import.meta.url);
const markdown = new MarkdownManager({ extensions: noteExtensions });

function saved(source: string) {
  const { prefix, body } = splitNote(source);
  return joinNote(prefix, markdown.serialize(markdown.parse(body)));
}

for (const note of (await readdir(project)).filter((file) => file.endsWith(".md"))) {
  test(`${note} round-trips`, async () => {
    const source = await readFile(new URL(note, project), "utf8");
    assert.equal(saved(source), source);
  });
}

test("code fences, html blocks and callouts round-trip", () => {
  const source = ["```js", "const n = 1;", "```", "", ":::{warning}", "Watch $\\gamma$.", ":::", ""].join(
    "\n",
  );
  assert.equal(saved(source), source);
});

test("frontmatter, math, a callout and an html plot block save byte-identically", () => {
  const source = [
    "---",
    "question: how-does-gamma-shape-the-envelope",
    "status: open",
    "---",
    "",
    "# Damping",
    "",
    "The envelope is $e^{-\\gamma t}$.",
    "",
    "```{html}",
    '<svg id="plot" viewBox="0 0 10 10"><polyline id="curve" points="0,8 10,2"></polyline></svg>',
    "```",
    "",
    ":::{note}",
    "With $\\gamma = 0$ the motion never decays.",
    ":::",
    "",
  ].join("\n");
  assert.equal(saved(source), source);
});

test("a save ends the note with one newline", () => {
  assert.equal(joinNote("---\nid: q\n---\n", "# Title\n\n"), "---\nid: q\n---\n# Title\n");
});

// The plot is an atom between the prose and the callout. Dropping it would still leave readable text.
test("oscillator.md keeps the plot between the paragraph and the callout", async () => {
  const source = await readFile(new URL("oscillator.md", project), "utf8");
  const blocks = markdown.parse(splitNote(source).body).content ?? [];
  const plot = blocks.findIndex((block) => block.type === "htmlBlock");
  assert.equal(blocks[plot - 1]?.type, "paragraph");
  assert.equal(blocks[plot + 1]?.type, "callout");
  assert.match(String(blocks[plot]?.attrs?.html), /<svg/);
});

test("a results table keeps alignment, inline math, code and escaped pipes", () => {
  const source = [
    "Sweep:",
    "",
    "| Run | $\\gamma$ | Error |",
    "| :--- | :---: | ---: |",
    "| 1 | 0.1 | `3e-4` |",
    "| 2 | **0.2** | a \\| b |",
    "",
    "Done.",
    "",
  ].join("\n");
  assert.equal(saved(source), source);
});

test("a table parses into rows of header and body cells", () => {
  const table = markdown.parse("| a | b |\n| --- | --- |\n| 1 | 2 |\n").content?.[0];
  assert.equal(table?.type, "table");
  assert.deepEqual(
    table?.content?.map((row) => row.content?.map((cell) => cell.type)),
    [
      ["tableHeader", "tableHeader"],
      ["tableCell", "tableCell"],
    ],
  );
});

test("MyST citations round-trip, including variants and several ids", () => {
  const source = "Trapping {cite}`lovelace2021temporal` and {cite:t}`a1,b2` appear in $x$.\n";
  assert.equal(saved(source), source);
});
