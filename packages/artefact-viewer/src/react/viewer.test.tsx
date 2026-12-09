import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { type Annotation, type ArtefactHost, DEFAULT_OPTIONS } from "../core/index.js";
import {
  AnnotationBarContext,
  AnnotationBarToggle,
  AnnotationList,
  ArtefactOutline,
  ArtefactViewer,
} from "./index.js";
import { Toolbar } from "./Toolbar.js";

// A host that offers nothing: the viewer needs no Lilac to render.
const host: ArtefactHost = {
  loadLibs: async () => ({}),
  openLink: () => {},
};
const buttons = (html: string) => [...html.matchAll(/aria-label="([^"]+)"/g)].map((match) => match[1]);
const render = (mode: "full" | "compact", editable = true, open = true) =>
  renderToStaticMarkup(
    <AnnotationBarContext.Provider value={[open, () => {}]}>
      <ArtefactViewer
        html="<p>hi</p>"
        title="Page"
        host={host}
        mode={mode}
        onAnnotate={editable ? () => {} : undefined}
      />
    </AnnotationBarContext.Provider>,
  );

test("the toolbar is off until the reader turns it on", () => {
  assert.doesNotMatch(render("full", true, false), /role="toolbar"/);
  assert.doesNotMatch(
    renderToStaticMarkup(
      <ArtefactViewer html="<p>hi</p>" title="Page" host={host} mode="full" onAnnotate={() => {}} />,
    ),
    /role="toolbar"/,
  );
});

test("both modes offer the same tools as icons, named on hover", () => {
  const tools = ["Add text", "Draw freehand", "Highlight text", "Erase marks"];
  assert.deepEqual(buttons(render("full")).slice(1, 5), tools);
  assert.deepEqual(buttons(render("compact")).slice(1, 5), tools);
  assert.match(render("full"), /data-tip="Add text"/);
  assert.doesNotMatch(render("full"), /<\/svg>Text</);
});

const bar = (tool: "text" | "draw" | "highlight" | "erase" | "") =>
  renderToStaticMarkup(
    <Toolbar mode="full" tool={tool} options={DEFAULT_OPTIONS} onPick={() => {}} onOptions={() => {}} />,
  );
const labels = (html: string) => [...html.matchAll(/aria-label="([^"]+)"/g)].map((match) => match[1]);

test("the five colors are always one click away, except while erasing", () => {
  for (const tool of ["", "text", "draw", "highlight"] as const)
    assert.deepEqual(
      labels(bar(tool)).filter((label) => ["Blue", "Red", "Pink", "Yellow", "Green"].includes(label ?? ""))
        .length,
      5,
    );
  assert.doesNotMatch(bar("erase"), /aria-label="Blue"/);
});

test("the active tool shows its sizes inline, and nothing is a dropdown", () => {
  assert.match(bar("draw"), /Pen 8 px/);
  assert.match(bar("text"), /Text 36 px/);
  assert.doesNotMatch(bar("highlight"), /Pen \d|Text \d/);
  assert.doesNotMatch(bar("erase"), /Pen \d|Text \d/);
  assert.doesNotMatch(bar("draw"), /<select|aria-haspopup|settings/);
});

test("the toggle is one small button a host can put in its own header", () => {
  const html = renderToStaticMarkup(<AnnotationBarToggle className="header-button" />);
  assert.match(html, /<button[^>]*class="header-button"[^>]*aria-label="Show annotation tools"/);
  // The bar itself has no toggle, so folding it leaves no row behind.
  assert.doesNotMatch(bar(""), /annotation tools/);
});

test("a host that renders its own toggle gets no floating one", () => {
  const html = renderToStaticMarkup(
    <ArtefactViewer
      html="<p>hi</p>"
      title="Page"
      host={host}
      mode="full"
      onAnnotate={() => {}}
      toggle="host"
    />,
  );
  assert.doesNotMatch(html, /class="av-peek"/);
});

test("without an edit handler the viewer is read-only: a frame and no toolbar", () => {
  const html = render("full", false);
  assert.match(html, /<iframe[^>]*sandbox="allow-scripts"/);
  assert.doesNotMatch(html, /role="toolbar"/);
});

test("the panes list marks and headings, and say so when there are none", () => {
  const items: Annotation[] = [
    { id: "a", at: "t", kind: "highlight", quote: "Damping", prefix: "", suffix: "", comment: "why?" },
    { id: "b", at: "t", kind: "text", point: { path: [], fx: 0, fy: 0 }, text: "check" },
    { id: "c", at: "t", kind: "ink", points: [[0, 0]] },
  ];
  const list = renderToStaticMarkup(<AnnotationList items={items} detached={["a"]} onReveal={() => {}} />);
  // A lost mark still shows its comment, then says it is not on the page.
  assert.match(list, /Damping.*why\?.*Not found on the page/);
  assert.match(list, /check.*Text/);
  assert.match(list, /Drawing/);
  assert.match(renderToStaticMarkup(<AnnotationList items={[]} onReveal={() => {}} />), /No annotations yet/);
  assert.match(
    renderToStaticMarkup(<ArtefactOutline html="<h1>Top</h1><h2>Part</h2>" onGoTo={() => {}} />),
    /Top.*Part/s,
  );
});
