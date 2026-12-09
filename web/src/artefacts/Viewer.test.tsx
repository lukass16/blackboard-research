import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { Bridge } from "../home/bridge";
import { Viewer } from "./Viewer";

// Only what the viewer calls: saving, and the two ways on to Lilac.
const bridge = { saveOpened: async () => ({}), openInLilac: async () => ({}) } as unknown as Bridge;
const props = { bridge, onClose: () => {}, onOpenedInLilac: () => {} };

test("the viewer shows the file name and a sandboxed frame, with no project chrome", () => {
  const html = renderToStaticMarkup(
    <Viewer opened={{ name: "report.html", seq: 1, html: "<p>hi</p>" }} {...props} />,
  );
  assert.match(html, /titlebar-status[^>]*>report\.html</);
  // Same lockdown as an artefact: scripts yes, same-origin no.
  assert.match(html, /<iframe[^>]*sandbox="allow-scripts"/);
  assert.doesNotMatch(html, /class="sidebar|chat-column|composer/);
  // The side panes start closed, and "Open in Lilac" is the way on to the regular window.
  assert.doesNotMatch(html, /viewer-pane/);
  assert.match(html, /Open in Blackboard/);
  // Both side toggles are labelled. The annotation tools stay folded behind their toggle until asked for.
  assert.match(html, /Outline/);
  assert.match(html, /Chat/);
  assert.match(html, /aria-label="Show annotation tools"/);
  assert.doesNotMatch(html, /role="toolbar"/);
});

test("a file that could not be read says so instead of showing a blank frame", () => {
  const html = renderToStaticMarkup(
    <Viewer opened={{ name: "gone.html", seq: 1, error: "ENOENT: no such file" }} {...props} />,
  );
  assert.match(html, /Can&#x27;t open this file/);
  assert.match(html, /ENOENT: no such file/);
  assert.doesNotMatch(html, /<iframe/);
});
