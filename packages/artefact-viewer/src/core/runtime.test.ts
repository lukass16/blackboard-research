import assert from "node:assert/strict";
import { test } from "node:test";
import { ANCHOR_JS, readFrameMessage, runtimeScript } from "./runtime.js";

// The anchoring code is a string that runs in the frame; here it runs in Node on plain text.
const anchor = new Function(`${ANCHOR_JS}; return { findQuote, quoteAt };`)() as {
  findQuote: (
    full: string,
    a: { quote: string; prefix: string; suffix: string },
  ) => { start: number; end: number } | null;
  quoteAt: (full: string, start: number, end: number) => { quote: string; prefix: string; suffix: string };
};

const text = "the loss falls. then the loss rises. finally the loss settles.";

test("a quote is found again from its words", () => {
  const start = text.indexOf("rises");
  const a = anchor.quoteAt(text, start, start + 5);
  assert.deepEqual(anchor.findQuote(text, a), { start, end: start + 5 });
});

test("a repeated quote resolves to the copy whose neighbors match", () => {
  for (const nth of [0, 1, 2]) {
    let start = -1;
    for (let i = 0; i <= nth; i++) start = text.indexOf("loss", start + 1);
    assert.equal(anchor.findQuote(text, anchor.quoteAt(text, start, start + 4))?.start, start);
  }
});

test("a quote that was edited away is not found", () => {
  const a = anchor.quoteAt(text, 4, 8);
  assert.equal(anchor.findQuote("something else entirely", a), null);
});

const paper =
  "We propose a new architecture that dispenses with recurrence entirely and relies on attention. Training is fast.";
const claim = anchor.quoteAt(paper, paper.indexOf("dispenses"), paper.indexOf(" and relies"));

test("a quote survives changed spacing and case", () => {
  const edited =
    "We propose a new architecture that\n  Dispenses   with recurrence ENTIRELY and relies on attention.";
  const hit = anchor.findQuote(edited, claim);
  assert.equal(hit && edited.slice(hit.start, hit.end), "Dispenses   with recurrence ENTIRELY");
});

test("a quote survives a small rewrite, and the match covers the new words", () => {
  const edited =
    "We propose a new architecture that dispenses with recurrences entirely and relies on attention.";
  const hit = anchor.findQuote(edited, claim);
  assert.equal(hit && edited.slice(hit.start, hit.end), "dispenses with recurrences entirely");
});

test("a near match picks the copy whose neighbors match", () => {
  const twice =
    "A: dispenses with recurrences entirely. B: we propose dispenses with recurrences entirely and relies on attention.";
  const hit = anchor.findQuote(twice, claim);
  assert.ok(hit && hit.start > twice.indexOf("B:"));
});

test("a rewrite beyond the similarity limit is lost, not guessed", () => {
  assert.equal(anchor.findQuote("The model replaces loops with something else altogether.", claim), null);
});

test("the neighbors are bounded, so a mark in a long page stays small", () => {
  const long = "x".repeat(500);
  const a = anchor.quoteAt(long, 200, 210);
  assert.ok(a.prefix.length <= 32 && a.suffix.length <= 32);
});

test("the runtime is one script that cannot close its own tag", () => {
  const script = runtimeScript();
  assert.ok(script.startsWith("<script>") && script.endsWith("</script>"));
  assert.equal(script.match(/<\/script/gi)?.length, 1);
  // It must at least parse as JavaScript.
  assert.doesNotThrow(() => new Function(script.slice(8, -9)));
});

test("frame messages are checked: only well-formed edits reach the host", () => {
  const mark = { id: "n-1", at: "t", kind: "ink", points: [[0, 0]] };
  assert.deepEqual(readFrameMessage({ lilacAnnot: { type: "ready" } }), { type: "ready" });
  assert.deepEqual(readFrameMessage({ lilacAnnot: { type: "select", id: "c2" } }), {
    type: "select",
    id: "c2",
  });
  assert.equal(readFrameMessage({ lilacAnnot: { type: "select", id: 2 } }), undefined);
  assert.deepEqual(readFrameMessage({ lilacAnnot: { type: "op", op: { type: "remove", id: "n-1" } } }), {
    type: "op",
    op: { type: "remove", id: "n-1" },
  });
  assert.equal(
    readFrameMessage({ lilacAnnot: { type: "op", op: { type: "add", annotation: mark } } })?.type,
    "op",
  );
  assert.equal(
    readFrameMessage({ lilacAnnot: { type: "op", op: { type: "add", annotation: { ...mark, kind: "x" } } } }),
    undefined,
  );
  assert.equal(readFrameMessage({ lilacAnnot: { type: "op", op: { type: "remove", id: 5 } } }), undefined);
  assert.equal(readFrameMessage({ other: 1 }), undefined);
  assert.equal(readFrameMessage(null), undefined);
});

test("the frame has text boxes and a drag eraser, no pins, and no serif font", () => {
  const script = runtimeScript();
  assert.doesNotMatch(script, /lilac-pin|"comment"|(^|[^-])serif|Georgia|Lora/);
  assert.match(script, /lilac-text/);
  assert.match(script, /tool !== "erase"/);
});

test("a click on a highlight opens a comment box, and commented highlights are underlined", () => {
  const script = runtimeScript();
  assert.match(script, /openComment\(hit\.item/);
  assert.match(script, /Add a comment/);
  assert.match(script, /text-decoration: underline dotted/);
});

// ----- AI passages: a detector quotes text with no context, so it must match across spacing and markup.
const { findPassage } = new Function(`${ANCHOR_JS}; return { findPassage };`)() as {
  findPassage: (full: string, text: string) => { start: number; end: number } | null;
};
const sliceOf = (full: string, text: string) => {
  const hit = findPassage(full, text);
  return hit && full.slice(hit.start, hit.end);
};

test("a passage is found despite spacing, case and line breaks", () => {
  assert.equal(
    sliceOf("Intro.\n  The model   is\nfast and cheap. Done.", "the model is fast and cheap."),
    "The model   is\nfast and cheap.",
  );
});

test("a passage split by inline markup, with no space between nodes, is found", () => {
  // Text nodes of `<p>The <b>model</b>is fast</p><p>Next</p>` joined, as the frame indexes them.
  const full = "The modelis fastNext";
  assert.equal(sliceOf(full, "The model is fast"), "The modelis fast");
});

test("a passage spanning two blocks is found", () => {
  assert.equal(
    sliceOf("Heading\n\nFirst para.\n\nSecond para.", "First para. Second para."),
    "First para.\n\nSecond para.",
  );
});

test("a passage with a small rewrite still matches nearby, and a missing one does not", () => {
  const full =
    "We propose a new architecture that dispenses with recurrences entirely and relies on attention.";
  assert.equal(
    sliceOf(full, "a new architecture that dispenses with recurrence entirely"),
    "a new architecture that dispenses with recurrences entirely",
  );
  assert.equal(findPassage(full, "completely unrelated sentence about cooking pasta"), null);
  assert.equal(findPassage(full, "   "), null);
});

test("the runtime handles the ai message", () => {
  assert.match(runtimeScript(), /message\.type === "ai"/);
});
