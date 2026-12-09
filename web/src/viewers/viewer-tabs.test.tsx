import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ViewerTabStrip } from "./ViewerTabs";

const render = (active?: string) =>
  renderToStaticMarkup(
    <ViewerTabStrip
      viewer={{ kind: "artefact", tabs: ["papers/a.pdf", "artefacts/fit.html"], active }}
      onSelect={() => {}}
      onShowList={() => {}}
      onClose={() => {}}
      onOpenInNewWindow={() => {}}
    />,
  );

test("the viewer's tabs: PDFs and artefacts side by side, the active one marked, each closable", () => {
  const html = render("artefacts/fit.html");
  assert.match(html, /role="tablist"/);
  assert.match(html, /aria-selected="false" class="viewer-tab-name">.*?<span>a\.pdf<\/span>/);
  // An artefact's tab drops the .html.
  assert.match(
    html,
    /class="viewer-tab is-active">.*?aria-selected="true" class="viewer-tab-name">.*?<span>fit<\/span>/,
  );
  assert.match(html, /aria-label="Close a\.pdf"/);
  assert.match(html, /aria-label="Close fit\.html"/);
});

test("with no tab active, the list of artefacts is the selected one", () => {
  assert.match(render(), /aria-selected="true" aria-label="All artefacts" class="viewer-tab-list is-active"/);
  assert.match(render("papers/a.pdf"), /aria-selected="false" aria-label="All artefacts"/);
});
