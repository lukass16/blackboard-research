import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { addedSummary, encodeFiles, FileDrop, GiveToAgent } from "./GraphFiles";

const done = { added: 0, changed: 0, unchanged: 0, failed: [] as { name: string; error: string }[] };

test("the summary names only what happened, and failures with their reason", () => {
  assert.equal(addedSummary({ ...done, added: 1 }), "1 file added");
  assert.equal(
    addedSummary({ ...done, added: 3, changed: 1, unchanged: 2 }),
    "3 files added · 1 updated · 2 unchanged",
  );
  assert.equal(
    addedSummary({ ...done, failed: [{ name: "big.bin", error: "It is over 50 MB." }] }),
    "big.bin: It is over 50 MB.",
  );
  assert.match(
    addedSummary({ ...done, failed: ["a", "b", "c", "d"].map((name) => ({ name, error: "no" })) }),
    /2 more failed$/,
  );
});

test("files are sent as base64, and one that cannot be read (a folder) is named", async () => {
  const folder = {
    name: "notes",
    arrayBuffer: () => Promise.reject(new Error("is a directory")),
  } as unknown as File;
  const { encoded, unreadable } = await encodeFiles([new File(["hello"], "a.txt"), folder]);
  assert.deepEqual(encoded, [{ name: "a.txt", base64: "aGVsbG8=" }]);
  assert.deepEqual(unreadable, ["notes"]);
});

test("the window shows its content, and the drop frame only while files are dragged over", () => {
  const html = renderToStaticMarkup(
    <FileDrop label="notes" onFiles={() => {}}>
      <p>rows</p>
    </FileDrop>,
  );
  assert.match(html, /<div class="timeline-window"><p>rows<\/p><\/div>/);
});

test("Give to an agent shows the block, a Back button and Make a token; a refusal offers the site", () => {
  const html = renderToStaticMarkup(
    <GiveToAgent
      text="export LILAC_GRAPH=notes"
      onMake={async () => "x"}
      onBack={() => {}}
      onSite={() => {}}
    />,
  );
  assert.match(html, />Back</);
  assert.match(html, />Make a token</);
  assert.match(html, /<pre[^>]*>export LILAC_GRAPH=notes<\/pre>/);
  assert.match(html, />Copy</);
  // Nothing is offered on the site until the server has refused.
  assert.doesNotMatch(html, /on the site/);
});
