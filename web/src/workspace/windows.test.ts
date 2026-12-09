import assert from "node:assert/strict";
import { test } from "node:test";
import {
  closeViewerTab,
  defaultLayoutWindows,
  isExperimentalKind,
  isHiddenKind,
  openViewerTab,
  toggleWindows,
  windowId,
  windowLabel,
} from "./windows";

test("ids identify a window: one per file, run and question, one per singleton kind", () => {
  assert.equal(windowId({ kind: "file", path: "notes/a.md" }), "file:notes/a.md");
  assert.equal(windowId({ kind: "runLog", id: "r1" }), "run:r1");
  assert.equal(windowId({ kind: "question", id: "q1", item: "task:1" }), "question:q1");
  // A report is named after its question's codeword, as people read it.
  assert.equal(windowId({ kind: "report", code: "gamma-fit" }), "report:gamma-fit");
  assert.equal(windowLabel({ kind: "report", code: "gamma-fit" }), "Report · Gamma-Fit");
  assert.equal(isExperimentalKind("report"), false);
  assert.equal(windowId({ kind: "diff", path: "a.md" }), "diff");
});

test("labels: file name, changes target, or the title a caller supplied", () => {
  assert.equal(windowLabel({ kind: "file", path: "notes/a.md" }), "a.md");
  assert.equal(windowLabel({ kind: "diff" }), "Changes");
  assert.equal(windowLabel({ kind: "diff", path: "notes/a.md" }), "Changes · a.md");
  assert.equal(windowLabel({ kind: "runLog", id: "r1", title: "train.py" }), "train.py");
  assert.equal(windowLabel({ kind: "runLog", id: "r1" }), "Run");
});

test("the window launcher is the chat workspace, and the shell and run logs stay out", () => {
  const kinds = (experimental: boolean) => toggleWindows(experimental).map(({ kind }) => kind);
  assert.deepEqual(kinds(false), ["project", "agents", "artefact", "knowledge"]);
  assert.deepEqual(kinds(true), ["project", "agents", "artefact", "knowledge", "research", "map", "sources"]);
  for (const kind of ["terminal", "diff", "runs", "runLog"] as const) assert.equal(isHiddenKind(kind), true);
});

test("runs and the research windows stay closed until Experimental is on", () => {
  for (const kind of ["runs", "runLog", "question", "research", "map", "sources"] as const)
    assert.equal(isExperimentalKind(kind), true);
  for (const kind of [
    "file",
    "diff",
    "terminal",
    "project",
    "agents",
    "artefact",
    "knowledge",
    "missing",
  ] as const)
    assert.equal(isExperimentalKind(kind), false);
});

test("the viewer is one window, titled Artefacts whatever it shows", () => {
  assert.equal(
    windowId({ kind: "artefact", tabs: ["artefacts/fit.html"], active: "artefacts/fit.html" }),
    "artefact",
  );
  assert.equal(windowLabel({ kind: "artefact" }), "Artefacts");
});

test("the default right sidebar is the project overview over the agent graph", () => {
  assert.deepEqual(
    defaultLayoutWindows(false).map(({ kind }) => kind),
    ["project", "agents"],
  );
});

test("artefacts and PDFs share one viewer: a new file adds a tab, an open one only switches to it", () => {
  const one = openViewerTab(undefined, "papers/a.pdf");
  assert.deepEqual(one, { kind: "artefact", tabs: ["papers/a.pdf"], active: "papers/a.pdf" });
  assert.equal(windowId(one), "artefact");
  const two = openViewerTab(one, "artefacts/b.html");
  assert.deepEqual(two.tabs, ["papers/a.pdf", "artefacts/b.html"]);
  assert.deepEqual(openViewerTab(two, "papers/a.pdf"), { ...two, active: "papers/a.pdf" });
  // From the list (no tab active), opening a file keeps the tabs.
  assert.deepEqual(openViewerTab({ ...two, active: undefined }, "artefacts/b.html"), {
    ...two,
    active: "artefacts/b.html",
  });
});

test("closing a tab: the right neighbour takes over, the last tab closes the viewer", () => {
  const viewer = { kind: "artefact" as const, tabs: ["a.pdf", "b.html", "c.pdf"], active: "b.html" };
  assert.equal(closeViewerTab(viewer, "b.html")?.active, "c.pdf");
  assert.equal(closeViewerTab({ ...viewer, active: "c.pdf" }, "c.pdf")?.active, "b.html");
  assert.equal(closeViewerTab(viewer, "a.pdf")?.active, "b.html");
  assert.equal(closeViewerTab({ kind: "artefact", tabs: ["a.pdf"], active: "a.pdf" }, "a.pdf"), undefined);
});

test("a brief is its own window, named after its task's codeword", () => {
  assert.equal(windowId({ kind: "brief", code: "gamma-fit" }), "brief:gamma-fit");
  assert.equal(windowLabel({ kind: "brief", code: "gamma-fit" }), "Brief · Gamma-Fit");
});
