import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { SEED_DRAFT } from "./seed";
import { Thread } from "./Thread";

test("the chat opens with the paper already in the box", () => {
  const html = renderToStaticMarkup(
    <Thread
      lines={[]}
      claims={[]}
      draft={SEED_DRAFT}
      onDraft={() => {}}
      onSubmit={() => {}}
      onFile={() => {}}
      onSelect={() => {}}
      onCite={() => {}}
      onLab={() => {}}
    />,
  );
  assert.match(html, new RegExp(SEED_DRAFT.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.match(html, /Press Enter/);
  assert.match(html, /aria-label="Message"/);
});
