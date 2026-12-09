import assert from "node:assert/strict";
import { test } from "node:test";
import { inboundAttachments } from "./Composer";
import {
  isQuoteShortcut,
  nearestQuote,
  pasteInbound,
  type QuoteAnchor,
  quoteChipSource,
  quoteFromSelection,
  quotePreview,
} from "./quote";

const chord = {
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  repeat: false,
};

test("Ctrl+L and Cmd+L add a selection, and the address-bar modifiers do not", () => {
  assert.equal(isQuoteShortcut({ ...chord, key: "l", ctrlKey: true }), true);
  assert.equal(isQuoteShortcut({ ...chord, key: "L", metaKey: true }), true);
  assert.equal(isQuoteShortcut({ ...chord, key: "l", ctrlKey: true, shiftKey: true }), false);
  assert.equal(isQuoteShortcut({ ...chord, key: "l", metaKey: true, altKey: true }), false);
  assert.equal(isQuoteShortcut({ ...chord, key: "l", ctrlKey: true, repeat: true }), false);
  assert.equal(isQuoteShortcut({ ...chord, key: "k", metaKey: true }), false);
});

test("a highlight becomes a quote, and a blank or composer highlight does not", () => {
  const theory: QuoteAnchor = { quoteSource: "Theory", parent: null };
  assert.equal(quoteFromSelection("   ", theory), undefined);
  assert.equal(quoteFromSelection("gamma", { composer: true, parent: theory }), undefined);
  assert.equal(quoteFromSelection("gamma", null, true), undefined);
  assert.deepEqual(quoteFromSelection("  gamma sets the envelope  ", theory), {
    text: "gamma sets the envelope",
    source: "Theory",
  });
  assert.deepEqual(quoteFromSelection("gamma", null), { text: "gamma", source: "Selection" });
});

test("the nearest labeled region names the quote, including a file under the prose", () => {
  const file: QuoteAnchor = { quoteSource: "src/fit.py", parent: null };
  const prose: QuoteAnchor = { parent: file };
  assert.deepEqual(nearestQuote(prose), { source: "src/fit.py", inComposer: false });
  const draft: QuoteAnchor = { composer: true, parent: { quoteSource: "Theory", parent: null } };
  assert.deepEqual(nearestQuote(draft), { source: "Theory", inComposer: true });
});

test("the chip shows a short preview and a file name, and the send keeps the full path", () => {
  const text = "The envelope stays smooth when the step is under two over gamma.";
  assert.equal(quotePreview(text), "The envelope stays smooth when the step i…");
  assert.equal(quotePreview("short line"), "short line");
  assert.equal(quoteChipSource("Theory"), "Theory");
  assert.equal(quoteChipSource("notes/finding.md"), "finding.md");
  const quote = quoteFromSelection(text, { quoteSource: "src/fit.py", parent: null });
  assert.ok(quote);
  assert.deepEqual(pasteInbound(quote.text, quote.source), {
    kind: "paste",
    text: `From src/fit.py:\n${text}`,
  });
  assert.deepEqual(pasteInbound("plain clipboard"), { kind: "paste", text: "plain clipboard" });
});

test("stacked quotes are separate paste attachments on the next send", async () => {
  const first = quoteFromSelection("gamma sets the envelope", { quoteSource: "Theory", parent: null });
  const second = quoteFromSelection("the step is 0.01", { quoteSource: "src/fit.py", parent: null });
  assert.ok(first && second);
  const attachments = await inboundAttachments(
    [],
    [
      { id: "a", text: first.text, lines: 1, source: first.source },
      { id: "b", text: second.text, lines: 1, source: second.source },
    ],
  );
  assert.deepEqual(attachments, [
    { kind: "paste", text: "From Theory:\ngamma sets the envelope" },
    { kind: "paste", text: "From src/fit.py:\nthe step is 0.01" },
  ]);
});
