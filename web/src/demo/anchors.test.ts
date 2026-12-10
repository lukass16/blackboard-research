import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { PASSAGES } from "./a-lab/paper";
import { findPassage, normalizePage, segmentRects, type TextItem } from "./anchors";

const pdf = new URL("../../public/papers/a-lab-2023.pdf", import.meta.url);

async function pageItems() {
  const task = pdfjs.getDocument({ data: new Uint8Array(readFileSync(pdf)), verbosity: 0 });
  const doc = await task.promise;
  const pages = new Map<number, { items: TextItem[]; transform: number[] }>();
  for (const page of new Set(PASSAGES.map((item) => item.page))) {
    const loaded = await doc.getPage(page);
    const content = await loaded.getTextContent();
    const items: TextItem[] = content.items.flatMap((item) => ("str" in item ? [item] : []));
    pages.set(page, { items, transform: loaded.getViewport({ scale: 1 }).transform });
  }
  await task.destroy();
  return pages;
}

test("every passage the reply points at is on its page of the 2023 PDF", async () => {
  const pages = await pageItems();
  for (const passage of PASSAGES) {
    const page = pages.get(passage.page);
    assert.ok(page, `page ${passage.page}`);
    const segments = findPassage(page.items, passage.text);
    assert.ok(segments?.length, `${passage.id} is on p. ${passage.page}`);
    const rects = segmentRects(page.items, segments, page.transform, 1);
    assert.ok(
      rects.length >= 1 && rects.every((rect) => rect.w > 0 && rect.h > 0),
      `${passage.id} has rects`,
    );
  }
});

test("the PDF is the original 2023 version, not the corrected text", async () => {
  const pages = await pageItems();
  const first = normalizePage(pages.get(1)?.items ?? []).text;
  assert.match(first, /41 of 58 target materials/);
  assert.doesNotMatch(first, /36 of 57/);
});

test("a hyphen that splits a word at a line end is joined", () => {
  const items: TextItem[] = [
    { str: "41 structural proto-", hasEOL: true, transform: [1, 0, 0, 1, 0, 0], width: 20 },
    { str: "types (Supplementary", transform: [1, 0, 0, 1, 0, -12], width: 20 },
  ];
  assert.equal(normalizePage(items).text, "41 structural prototypes (Supplementary");
  assert.deepEqual(findPassage(items, "structural prototypes"), [
    { item: 0, start: 3, end: 19 },
    { item: 1, start: 0, end: 5 },
  ]);
});
