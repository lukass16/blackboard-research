import assert from "node:assert/strict";
import { test } from "node:test";
import { arxivId, claimMessage, doiOf, paperFromAtom, paperFromCrossref, parseClaimLines } from "./text";

const paragraphs = [
  { text: "The A-Lab successfully synthesized 36 of 57 target materials in 17 days." },
  { text: "All target materials considered in this work are new to the lab." },
];

test("a copied excerpt is kept and an invented one is dropped", () => {
  const reply = [
    "They made the targets. | 1 | successfully synthesized 36 of 57 target materials",
    "They invented fusion. | 2 | a passage that is not in the paper",
  ].join("\n");
  const claims = parseClaimLines(reply, paragraphs);
  assert.equal(claims.length, 1);
  assert.equal(claims[0]?.text, "They made the targets.");
  assert.equal(claims[0]?.locator, "¶1");
});

test("the ask to the model fits in one chat message", () => {
  const message = claimMessage(Array.from({ length: 20 }, () => ({ text: "word ".repeat(80) })));
  assert.ok(message.length < 4000);
  assert.match(message, /claim \| paragraph number \| excerpt/);
});

test("an arXiv link and a DOI are recognized, and their abstracts become paragraphs", () => {
  assert.equal(arxivId("https://arxiv.org/pdf/1706.03762v2"), "1706.03762");
  assert.equal(doiOf("https://doi.org/10.1038/s41586-023-06734-w"), "10.1038/s41586-023-06734-w");
  const atom = paperFromAtom(
    "<feed><title>ArXiv Query</title><entry><title>Attention</title><summary>We propose a new network.</summary></entry></feed>",
    "https://arxiv.org/abs/1706.03762",
  );
  assert.equal(atom?.title, "Attention");
  assert.match(atom?.paragraphs[0]?.text ?? "", /new network/);
  const crossref = paperFromCrossref(
    {
      message: {
        title: ["A-Lab"],
        abstract: "<jats:p>We introduce the A-Lab for synthesis of powders.</jats:p>",
      },
    },
    "https://doi.org/10.1038/s41586-023-06734-w",
  );
  assert.equal(crossref?.title, "A-Lab");
  assert.match(crossref?.paragraphs[0]?.text ?? "", /A-Lab/);
});
