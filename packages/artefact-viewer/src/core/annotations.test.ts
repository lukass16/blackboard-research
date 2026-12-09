import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type Annotation,
  annotateHtml,
  applyOp,
  isAnnotation,
  mergeMarks,
  readAnnotationItems,
  readAnnotations,
  stripAnnotations,
  writeAnnotations,
} from "./annotations.js";

const page = "<!doctype html><html><head><title>t</title></head><body><p>Damping fits.</p></body></html>";
const highlight: Annotation = {
  id: "n-1",
  at: "2026-11-09T10:00:00Z",
  kind: "highlight",
  color: "#fde047",
  quote: "Damping",
  prefix: "",
  suffix: " fits.",
  comment: "Check this.",
};
const pin: Annotation = {
  id: "n-2",
  at: "2026-11-09T10:01:00Z",
  kind: "text",
  size: 18,
  point: { path: [0], fx: 0.5, fy: 0.25 },
  text: "Check </script> this",
};
const stroke: Annotation = {
  id: "n-3",
  at: "2026-11-09T10:02:00Z",
  kind: "ink",
  width: 4,
  points: [
    [0.1, 0.2],
    [0.3, 0.4],
  ],
};

test("marks round-trip through the file's own block, in the head", () => {
  const written = writeAnnotations(page, [highlight, pin, stroke]);
  assert.deepEqual(readAnnotations(written), [highlight, pin, stroke]);
  assert.ok(written.indexOf("lilac-annotations") < written.indexOf("</head>"));
  // The page itself is untouched, and stripping gives it back exactly.
  assert.equal(stripAnnotations(written), page);
});

test("text that would close the script tag stays inside the block", () => {
  const written = writeAnnotations(page, [pin]);
  assert.equal(written.match(/<\/script>/g)?.length, 1);
  assert.deepEqual(readAnnotations(written), [pin]);
});

test("writing again replaces the block, and an empty list removes it", () => {
  const once = writeAnnotations(page, [highlight]);
  const twice = writeAnnotations(once, [pin]);
  assert.equal(twice.match(/lilac-annotations/g)?.length, 1);
  assert.deepEqual(readAnnotations(twice), [pin]);
  assert.equal(writeAnnotations(twice, []), page);
});

test("a file with no head or body still takes the block", () => {
  assert.deepEqual(readAnnotations(writeAnnotations("<p>bare</p>", [highlight])), [highlight]);
});

test("a broken block or a bad mark reads as absent, never as an error", () => {
  assert.deepEqual(readAnnotations('<script id="lilac-annotations">{nope</script>'), []);
  const mixed = `<script id="lilac-annotations">${JSON.stringify({ v: 1, items: [highlight, { id: "x", kind: "bogus" }, { ...pin, text: "x", point: { path: [-1], fx: 0, fy: 0 } }] })}</script>`;
  assert.deepEqual(readAnnotations(mixed), [highlight]);
  // The bad entries are still in the file as stored.
  assert.equal(readAnnotationItems(mixed).length, 3);
  assert.ok(!isAnnotation({ ...stroke, points: [[1, "2"]] }));
  assert.ok(!isAnnotation({ ...highlight, quote: "" }));
});

test("add, update and remove apply by id", () => {
  const added = applyOp([highlight], { type: "add", annotation: pin });
  assert.deepEqual(
    added.map((a) => a.id),
    ["n-1", "n-2"],
  );
  // Adding an id that exists replaces it, so a retried edit never doubles a mark.
  assert.equal(applyOp(added, { type: "add", annotation: pin }).length, 2);
  const edited = applyOp(added, { type: "update", annotation: { ...pin, text: "new" } });
  assert.equal(edited[1]?.text, "new");
  assert.deepEqual(applyOp(edited, { type: "remove", id: "n-1" }), [edited[1]]);
});

test("an edit applies to the latest copy of the file and keeps marks already in it", () => {
  const latest = writeAnnotations(page, [highlight]);
  const next = annotateHtml(latest, { type: "add", annotation: stroke });
  assert.deepEqual(readAnnotations(next), [highlight, stroke]);
});

test("pins and notes saved before text boxes read as text boxes", () => {
  const old = { ...pin, text: "check", kind: "comment" };
  const note = { ...old, id: "n-9", kind: "note" };
  const html = `<script id="lilac-annotations">${JSON.stringify({ v: 1, items: [old, note] })}</script>`;
  assert.deepEqual(
    readAnnotations(html).map((a) => a.kind),
    ["text", "text"],
  );
  // A frame may only send the current kinds.
  assert.ok(!isAnnotation(old));
});

test("colors and sizes are checked: only plain hex and sane numbers pass", () => {
  assert.ok(!isAnnotation({ ...highlight, color: "red; } body { display: none" }));
  assert.ok(!isAnnotation({ ...highlight, color: "#fff" }));
  assert.ok(!isAnnotation({ ...pin, size: 0 }));
  assert.ok(!isAnnotation({ ...stroke, width: 1e9 }));
  assert.ok(isAnnotation({ ...highlight, color: undefined }));
});

// A file written before format 2: version 1 block, a comment kept under `text`, one mark per line not required.
const { comment: _, ...bare } = highlight;
const oldFile = `<html><head><script type="application/json" id="lilac-annotations">${JSON.stringify({ v: 1, items: [{ ...bare, text: "Check this." }, pin] }).replace(/</g, "\\u003c")}</script></head><body><p>Damping fits.</p></body></html>`;

test("a file written before format 2 reads, and its comment is the highlight's comment", () => {
  assert.deepEqual(readAnnotations(oldFile), [highlight, pin]);
});

test("a write keeps items and fields this version does not know", () => {
  const proposal = {
    id: "n-9",
    kind: "highlight",
    quote: "fits",
    prefix: "",
    suffix: ".",
    state: "proposed",
    proposedBy: "scout",
    reason: "key",
    cite: "p2",
    at: "t",
  };
  const future = { id: "n-10", kind: "sketch", strokes: [1, 2, 3] };
  const withExtra = { ...highlight, future: { x: 1 } };
  const file = writeAnnotations(page, [withExtra, proposal, future]);
  // Neither reserved fields nor unknown kinds show as marks, and no writer accepts them from a frame.
  assert.deepEqual(readAnnotations(file), [withExtra]);
  assert.ok(!isAnnotation(proposal));
  const edited = annotateHtml(file, { type: "update", annotation: { ...highlight, comment: "New." } });
  const items = readAnnotationItems(edited);
  assert.deepEqual(items[1], proposal);
  assert.deepEqual(items[2], future);
  assert.deepEqual(items[0], { ...highlight, comment: "New.", future: { x: 1 } });
  // Removing a comment drops the field, since the edit says there is none.
  const { comment: _c, ...cleared } = highlight;
  assert.equal(
    readAnnotationItems(annotateHtml(edited, { type: "update", annotation: cleared }))[0]?.comment,
    undefined,
  );
  assert.deepEqual(readAnnotationItems(annotateHtml(edited, { type: "remove", id: "n-1" })), [
    proposal,
    future,
  ]);
});

test("the block is written as version 2, one item per line, with a note for agents", () => {
  const file = writeAnnotations(page, [highlight, stroke]);
  assert.match(file, /<!-- Lilac annotations:/);
  assert.match(file, /\{"v":2,"items":\[\n/);
  const hits = file.split("\n").filter((line) => line.includes('"kind":"highlight"'));
  assert.equal(hits.length, 1);
  assert.match(hits[0] ?? "", /"quote":"Damping".*"comment":"Check this\."/);
  // Re-writing never stacks notes, and stripping still gives the page back.
  assert.equal(writeAnnotations(file, [highlight]).match(/<!-- Lilac annotations:/g)?.length, 1);
  assert.equal(stripAnnotations(file), page);
});

test("a mark that is lost from the page stays in the file through later edits", () => {
  const lost = { ...highlight, id: "n-lost", quote: "Gone words", suffix: "" };
  const moved = writeAnnotations("<p>Different text.</p>", [lost]);
  const next = annotateHtml(moved, { type: "add", annotation: stroke });
  assert.deepEqual(readAnnotations(next), [lost, stroke]);
});

test("marks merge by id against the last sync, whichever side changed", () => {
  const [a, b, c, d] = [1, 2, 3, 4].map((n) => ({ ...highlight, id: `n-${n}`, comment: `c${n}` }));
  const base = [a, b, c];
  // Ours: edits a, removes b, adds d. Theirs: removes c, leaves a and b, adds e.
  const e = { ...highlight, id: "n-5" };
  const ours = [{ ...a, comment: "mine" }, c, d];
  const theirs = [a, b, e];
  assert.deepEqual(mergeMarks(base, ours, theirs), [{ ...a, comment: "mine" }, e, d]);
  // Both edit one mark: theirs wins. One edits and the other removes: the edit stays.
  assert.deepEqual(mergeMarks([a], [{ ...a, comment: "x" }], [{ ...a, comment: "y" }]), [
    { ...a, comment: "y" },
  ]);
  assert.deepEqual(mergeMarks([a], [{ ...a, comment: "x" }], []), [{ ...a, comment: "x" }]);
  assert.deepEqual(mergeMarks([a], [], [{ ...a, comment: "y" }]), [{ ...a, comment: "y" }]);
  assert.deepEqual(mergeMarks([], [], []), []);
});
