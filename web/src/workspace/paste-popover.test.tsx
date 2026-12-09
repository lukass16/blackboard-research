import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { PasteChip } from "./paste-popover";

test("the preview opens on click and shows a scroll body with a close control", () => {
  const html = renderToStaticMarkup(
    <PasteChip
      paste={{ text: "line one\nline two", lines: 2 }}
      open
      onToggle={() => {}}
      onClose={() => {}}
      onRemove={() => {}}
    />,
  );
  assert.match(html, /role="dialog"/);
  assert.match(html, /paste-popover-body/);
  assert.match(html, /aria-label="Close preview"/);
  assert.match(html, /line one/);
  assert.equal(html.includes("paste-popover-close"), true);
});

test("a closed paste chip does not mount the preview dialog", () => {
  const html = renderToStaticMarkup(
    <PasteChip
      paste={{ text: "hidden", lines: 1 }}
      open={false}
      onToggle={() => {}}
      onClose={() => {}}
      onRemove={() => {}}
    />,
  );
  assert.equal(html.includes('role="dialog"'), false);
  assert.match(html, /aria-expanded="false"/);
});
