import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_PANES, type PaneLayout, toggleMinimized, zoomPane } from "../workspace/panes";
import { PaneFrame } from "./PaneFrame";

// The server renderer has no DOM, so stub elements stand in for the pane's host and header slot.
const stub = {} as HTMLElement;
const render = (id: string, layout: PaneLayout = DEFAULT_PANES, maximized = false) =>
  renderToStaticMarkup(
    <PaneFrame
      pane={layout.find((item) => item.id === id) as never}
      layout={layout}
      onLayout={() => {}}
      onReset={() => {}}
      host={stub}
      slot={stub}
      extra="own-control"
      maximized={maximized}
      onMaximize={() => {}}
    />,
  );

test("a pane's header has a title, its own controls, fill-the-window and the actions menu", () => {
  const html = render("agents");
  assert.match(html, /class="pane-title">Agent graph</);
  assert.match(html, /own-control/);
  assert.match(html, /aria-label="Fill the window with Agent graph"/);
  assert.match(html, /aria-label="Agent graph actions"/);
  assert.match(html, /class="pane-body"/);
  assert.equal(html.match(/<header/g)?.length, 1);
});

test("a tool pane is titled by its window label and has a close button", () => {
  const html = render("agents");
  assert.match(html, /class="pane-title">Agent graph</);
  assert.match(html, /aria-label="Close Agent graph"/);
});

test("the Channel and the sidebar sections have no close button", () => {
  for (const [id, title] of [
    ["chat", "Channel"],
    ["roster", "Agents"],
    ["threads", "Threads"],
    ["files", "Files"],
  ])
    assert.equal(render(id).includes(`Close ${title}`), false);
});

test("a zoomed pane scales its body only", () => {
  const html = render("project", zoomPane(DEFAULT_PANES, "project", 1.5));
  assert.match(html, /class="pane-body" style="zoom:1.5"/);
  assert.match(render("project"), /class="pane-body">/);
});

test("the sidebar sections carry no pane controls: no fill-the-window, actions menu or close", () => {
  for (const [id, title] of [
    ["roster", "Agents"],
    ["files", "Files"],
    ["artefacts", "Artefacts"],
  ]) {
    const html = render(id);
    assert.match(html, /own-control/);
    for (const label of [`Fill the window with ${title}`, `${title} actions`, `Close ${title}`])
      assert.equal(html.includes(label), false, label);
  }
});

test("a filling pane offers restore", () => {
  assert.match(render("agents", DEFAULT_PANES, true), /aria-label="Restore Agent graph to the layout"/);
  assert.match(render("chat"), /aria-label="Fill the window with Channel"/);
});

test("a minimized pane is its header alone", () => {
  const html = render("agents", toggleMinimized(DEFAULT_PANES, "agents"));
  assert.match(html, /aria-label="Restore Agent graph"/);
  assert.equal(html.includes("pane-body"), false);
  assert.equal(html.includes("own-control"), false);
});

test("a foldable pane's title folds it to its header and unfolds it again", () => {
  const foldable = (layout: PaneLayout) =>
    renderToStaticMarkup(
      <PaneFrame
        pane={layout.find((item) => item.id === "files") as never}
        layout={layout}
        onLayout={() => {}}
        onReset={() => {}}
        host={stub}
        slot={stub}
        foldable
        onMaximize={() => {}}
      />,
    );
  assert.match(
    foldable(DEFAULT_PANES),
    /<button type="button" class="pane-title section-toggle" aria-expanded="true">.*Files<\/button>/,
  );
  const folded = foldable(toggleMinimized(DEFAULT_PANES, "files"));
  assert.match(folded, /aria-expanded="false">.*Files<\/button>/);
  assert.equal(folded.includes('class="pane-body"'), false);
});
