import assert from "node:assert/strict";
import { test } from "node:test";
import { middleEllipsis } from "./chat";
import { chatBlocks, safeHref, separateSteps } from "./chat-markdown-core";

test("a glued step becomes its own paragraph, and an abbreviation stays", () => {
  assert.equal(separateSteps("current state.Ready to start!"), "current state.\n\nReady to start!");
  assert.equal(separateSteps("Ask Dr.Smith later"), "Ask Dr.Smith later");
  const blocks = chatBlocks("current state.Ready to start!");
  assert.deepEqual(
    blocks.map((block) =>
      block.kind === "p" ? block.inlines.map((inline) => inline.kind === "text" && inline.text) : block.kind,
    ),
    [["current state."], ["Ready to start!"]],
  );
});

test("lists, bold, code, links, and fences render as blocks", () => {
  const blocks = chatBlocks(
    "See **the bound** in `NOTES.md` and [the note](https://example.com/note).\n- one\n- two\n\n```\nx = 1\n```",
  );
  const paragraph = blocks[0];
  assert.equal(paragraph?.kind, "p");
  if (paragraph?.kind !== "p") return;
  assert.deepEqual(
    paragraph.inlines.map((inline) => inline.kind),
    ["text", "bold", "text", "code", "text", "link", "text"],
  );
  assert.equal(blocks[1]?.kind, "ul");
  if (blocks[1]?.kind === "ul") assert.equal(blocks[1].items.length, 2);
  assert.deepEqual(blocks[2], { kind: "pre", code: "x = 1", lang: undefined });
});

test("headings, tables, nested lists, fences, and unsafe links", () => {
  assert.equal(safeHref("https://ok.dev/x"), "https://ok.dev/x");
  assert.equal(safeHref("javascript:alert(1)"), undefined);

  const blocks = chatBlocks(
    "## Status\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n- outer\n  - inner\n\n```ts\nconst x = 1\n```\n\n[bad](javascript:run)",
  );
  assert.equal(blocks[0]?.kind, "h");
  if (blocks[0]?.kind === "h") assert.equal(blocks[0].level, 2);
  assert.equal(blocks[1]?.kind, "table");
  const list = blocks[2];
  assert.equal(list?.kind, "ul");
  if (list?.kind === "ul") {
    assert.equal(list.items[0]?.blocks[0]?.kind, "ul");
  }
  const fence = blocks[3];
  assert.equal(fence?.kind, "pre");
  if (fence?.kind === "pre") {
    assert.equal(fence.lang, "ts");
    assert.match(fence.code, /const x/);
  }
  const linkPara = blocks[4];
  assert.equal(linkPara?.kind, "p");
  if (linkPara?.kind === "p") {
    assert.ok(!linkPara.inlines.some((inline) => inline.kind === "link"));
    assert.ok(linkPara.inlines.some((inline) => inline.kind === "text" && inline.text === "bad"));
  }
});

test("a long project path keeps its ends and stays a file reference", () => {
  const path = "src/experiments/oscillator/runs/2024/final/fit.py";
  assert.equal(middleEllipsis(path, 24).includes("…"), true);
  assert.equal(middleEllipsis("src/fit.py"), "src/fit.py");
  const blocks = chatBlocks(`Updated ${path}.`);
  const paragraph = blocks[0];
  assert.equal(paragraph?.kind, "p");
  if (paragraph?.kind !== "p") return;
  const ref = paragraph.inlines.find((inline) => inline.kind === "ref");
  assert.equal(ref?.kind, "ref");
  if (ref?.kind !== "ref") return;
  assert.equal(ref.title, path);
  assert.equal(ref.target.kind, "file");
  assert.match(ref.label, /…/);
  assert.match(ref.label, /fit\.py$/);
});

test("a bare | in prose is a paragraph, not an endless table row", () => {
  for (const text of ["The norm is $|x|$ here", "a || b", "ls | grep foo", "A | B"]) {
    const blocks = chatBlocks(text);
    assert.deepEqual(
      blocks.map((block) => block.kind),
      ["p"],
      text,
    );
  }
  // A real table still starts a block mid-paragraph.
  assert.deepEqual(
    chatBlocks("intro | text\n| a | b |\n| - | - |\n| 1 | 2 |").map((block) => block.kind),
    ["p", "table"],
  );
});

test("a known #thread in prose becomes a thread reference; an unknown one stays text", () => {
  const [block] = chatBlocks("Started #damping, not #nothing.", [], ["damping"]);
  const inlines = block?.kind === "p" ? block.inlines : [];
  assert.deepEqual(
    inlines.map((inline) =>
      inline.kind === "ref" ? inline.target : inline.kind === "text" ? inline.text : "",
    ),
    ["Started ", { kind: "thread", id: "damping" }, ", not #nothing."],
  );
});
