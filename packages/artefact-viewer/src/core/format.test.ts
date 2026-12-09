import assert from "node:assert/strict";
import { test } from "node:test";
import { readMeta, readOutline } from "./format.js";

test("metadata comes from the block, then <title>, then the host's fallback", () => {
  const block =
    '<script type="application/json" id="lilac-artefact">{"id":"a-1","type":"note","title":"Fit","createdBy":"Numerics"}</script>';
  assert.deepEqual(readMeta(`<title>x</title>${block}`, "file"), {
    id: "a-1",
    type: "note",
    title: "Fit",
    createdBy: "Numerics",
    createdAt: undefined,
    authors: undefined,
    published: undefined,
    source: undefined,
  });
  assert.equal(readMeta("<title>Fit &amp; envelope</title>", "file").title, "Fit & envelope");
  assert.equal(readMeta("<p>bare</p>", "file").title, "file");
  // A file the block does not vouch for is never a note.
  assert.equal(readMeta('<script id="lilac-artefact">{"type":"note",</script>', "f").type, "view");
});

test("the outline lists h1 to h3 in order and ignores scripts and comments", () => {
  const html = `<h1>Top</h1><!-- <h2>hidden</h2> --><script>const s = "<h2>fake</h2>"</script>
    <h2 class="x">Part <em>one</em></h2><h4>deep</h4><h3>Detail &amp; more</h3><h2> </h2>`;
  assert.deepEqual(readOutline(html), [
    { level: 1, text: "Top" },
    { level: 2, text: "Part one" },
    { level: 3, text: "Detail & more" },
  ]);
});

test("format 2 metadata names a paper's authors, date and source", () => {
  const block = JSON.stringify({
    v: 2,
    id: "a-7k2m",
    type: "view",
    title: "Attention Is All You Need",
    authors: ["A. Vaswani", 7, " "],
    published: "2017-06-12",
    source: { link: "https://arxiv.org/abs/1706.03762", pdfSha256: "9f2c", converter: "arxiv-html" },
  });
  const meta = readMeta(`<script id="lilac-artefact">${block}</script>`, "file");
  assert.deepEqual(meta.authors, ["A. Vaswani"]);
  assert.equal(meta.published, "2017-06-12");
  assert.deepEqual(meta.source, {
    link: "https://arxiv.org/abs/1706.03762",
    pdfSha256: "9f2c",
    converter: "arxiv-html",
  });
});
