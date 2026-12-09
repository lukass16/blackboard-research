import assert from "node:assert/strict";
import { test } from "node:test";
import {
  canClose,
  closePane,
  DEFAULT_PANES,
  EMPTY_PROJECT_PANES,
  movePane,
  openPane,
  PANE_MIN_HEIGHT,
  PANE_ZOOM,
  type PaneLayout,
  panesIn,
  paneTitle,
  parsePanes,
  resetStack,
  resizeStack,
  toggleMinimized,
  zoomPane,
} from "./panes";

const ids = (layout: PaneLayout, area: "left" | "main" | "right") => panesIn(layout, area).map((p) => p.id);
const find = (layout: PaneLayout, id: string) => layout.find((p) => p.id === id);

test("the default layout is agents and threads on the left, the channel in the centre", () => {
  assert.deepEqual(ids(DEFAULT_PANES, "left"), ["roster", "threads"]);
  assert.deepEqual(ids(DEFAULT_PANES, "main"), ["chat"]);
  assert.deepEqual(ids(DEFAULT_PANES, "right"), ["agents"]);
});

test("opening a tool adds a pane on the right, and opening it again only restores it", () => {
  const added = openPane(DEFAULT_PANES, "terminal", { kind: "terminal" });
  assert.deepEqual(ids(added, "right"), ["terminal", "agents"]);
  const collapsed = toggleMinimized(added, "terminal");
  const again = openPane(collapsed, "terminal", { kind: "terminal" });
  assert.equal(again.length, added.length);
  assert.equal(find(again, "terminal")?.minimized, false);
});

test("the Channel stays in the centre: it never moves, folds or closes", () => {
  assert.equal(movePane(DEFAULT_PANES, "chat", "left"), DEFAULT_PANES);
  assert.equal(toggleMinimized(DEFAULT_PANES, "chat"), DEFAULT_PANES);
  assert.equal(closePane(DEFAULT_PANES, "chat"), DEFAULT_PANES);
  assert.equal(canClose("chat"), false);
});

test("minimizing a side pane collapses it, and again restores it", () => {
  const collapsed = toggleMinimized(DEFAULT_PANES, "threads");
  assert.equal(find(collapsed, "threads")?.minimized, true);
  assert.equal(find(toggleMinimized(collapsed, "threads"), "threads")?.minimized, false);
});

test("the left sidebar's sections never close; tools do", () => {
  assert.equal(closePane(DEFAULT_PANES, "roster"), DEFAULT_PANES);
  assert.equal(closePane(DEFAULT_PANES, "threads"), DEFAULT_PANES);
  assert.equal(canClose("roster"), false);
  assert.equal(canClose("threads"), false);
  assert.equal(canClose("terminal"), true);
});

test("a side pane can move to the other column, and lands below the others", () => {
  const next = movePane(DEFAULT_PANES, "agents", "left");
  assert.deepEqual(ids(next, "left"), ["roster", "threads", "agents"]);
  assert.equal(movePane(DEFAULT_PANES, "roster", "left"), DEFAULT_PANES);
});

test("closing removes a tool pane", () => {
  const opened = openPane(DEFAULT_PANES, "knowledge-window", { kind: "knowledge" });
  assert.deepEqual(ids(closePane(opened, "knowledge-window"), "right"), ["agents"]);
});

test("files stay out of a restored layout; Knowledge and the artefact viewer come back", () => {
  const old = [
    { id: "roster", area: "left", minimized: false },
    { id: "files", area: "left", minimized: true },
    { id: "artefacts", area: "left", minimized: false },
    { id: "knowledge", area: "left", minimized: false },
    { id: "chat", area: "main", minimized: false },
    { id: "project", area: "right", minimized: false, params: { kind: "project" } },
    { id: "knowledge-window", area: "right", minimized: false, params: { kind: "knowledge" } },
    {
      id: "artefact",
      area: "right",
      minimized: false,
      params: { kind: "artefact", tabs: ["artefacts/fit.html"], active: "artefacts/fit.html" },
    },
  ];
  const parsed = parsePanes(JSON.stringify(old));
  assert.deepEqual(ids(parsed, "left"), ["roster", "threads"]);
  assert.equal(find(parsed, "files"), undefined);
  assert.equal(find(parsed, "artefacts"), undefined);
  assert.equal(find(parsed, "knowledge"), undefined);
  assert.equal(find(parsed, "project"), undefined);
  assert.equal(find(parsed, "knowledge-window")?.area, "right");
  assert.equal(find(parsed, "artefact")?.area, "right");
});

test("a layout saved before the Threads section gets it in the left column, below Agents", () => {
  const old = DEFAULT_PANES.filter((item) => item.id !== "threads");
  assert.deepEqual(parsePanes(JSON.stringify(old)), DEFAULT_PANES);
});

test("sidebar sections stay in the left column: they never move, and a saved layout brings them home", () => {
  assert.equal(movePane(DEFAULT_PANES, "threads", "right"), DEFAULT_PANES);
  const moved = DEFAULT_PANES.map((item) => (item.id === "threads" ? { ...item, area: "right" } : item));
  assert.deepEqual(ids(parsePanes(JSON.stringify(moved)), "left"), ["roster", "threads"]);
});

test("titles: built-ins have fixed names, tools use their window label", () => {
  assert.equal(paneTitle(find(DEFAULT_PANES, "roster") as never), "Agents");
  assert.equal(paneTitle(find(DEFAULT_PANES, "agents") as never), "Agent graph");
});

test("a saved layout round-trips; an unreadable one falls back to the default", () => {
  const moved = openPane(movePane(DEFAULT_PANES, "agents", "left"), "file:a.md", {
    kind: "file",
    path: "a.md",
  });
  assert.deepEqual(parsePanes(JSON.stringify(moved)), moved);
  assert.equal(parsePanes(null), EMPTY_PROJECT_PANES);
  assert.equal(parsePanes("{"), EMPTY_PROJECT_PANES);
  assert.equal(
    parsePanes(JSON.stringify([{ id: "nope", area: "main", minimized: false }])),
    EMPTY_PROJECT_PANES,
  );
});

test("an empty project opens the left sidebar and leaves the right column empty", () => {
  assert.ok(EMPTY_PROJECT_PANES.filter((item) => item.area === "left").every((item) => !item.minimized));
  assert.deepEqual(ids(EMPTY_PROJECT_PANES, "left"), ["roster", "threads"]);
  assert.deepEqual(ids(EMPTY_PROJECT_PANES, "right"), []);
  assert.deepEqual(ids(EMPTY_PROJECT_PANES, "main"), ["chat"]);
});

test("a layout saved by the old expand-to-centre is repaired: Agents back on top, Channel central", () => {
  // What Lukass's Mac saved: Agents swapped into the centre, the Channel parked under Files.
  const broken = [
    { id: "roster", area: "main", minimized: false },
    { id: "files", area: "left", minimized: true },
    { id: "chat", area: "left", minimized: false, size: 300 },
    { id: "project", area: "right", minimized: false, params: { kind: "project" } },
  ];
  const repaired = parsePanes(JSON.stringify(broken));
  assert.deepEqual(ids(repaired, "left"), ["roster", "threads"]);
  assert.deepEqual(ids(repaired, "main"), ["chat"]);
  assert.equal(find(repaired, "files"), undefined);
  assert.equal(find(repaired, "chat")?.size, undefined);
});

test("a layout that lost a sidebar section or the Channel gets them back", () => {
  const lost = parsePanes(JSON.stringify([{ id: "files", area: "left", minimized: false }]));
  assert.deepEqual(ids(lost, "left"), ["roster", "threads"]);
  assert.deepEqual(ids(lost, "main"), ["chat"]);
  const noThreads = parsePanes(JSON.stringify(DEFAULT_PANES.filter((item) => item.id !== "threads")));
  assert.deepEqual(ids(noThreads, "left"), ["roster", "threads"]);
  const tool = { id: "terminal", area: "main", minimized: false, params: { kind: "terminal" } };
  assert.deepEqual(ids(parsePanes(JSON.stringify([...DEFAULT_PANES, tool])), "right"), [
    "agents",
    "terminal",
  ]);
});

const stacked = openPane(DEFAULT_PANES, "knowledge-window", { kind: "knowledge" });
const right = [
  { id: "knowledge-window", height: 400 },
  { id: "agents", height: 300 },
];

test("dragging a boundary moves height between the two panes beside it and keeps the total", () => {
  const next = resizeStack(stacked, right, "knowledge-window", 100);
  assert.equal(find(next, "knowledge-window")?.size, 500);
  assert.equal(find(next, "agents")?.size, 200);
  assert.equal(find(next, "chat")?.size, undefined);
});

test("a drag stops where either pane would go under the minimum height", () => {
  assert.equal(find(resizeStack(stacked, right, "knowledge-window", 1000), "agents")?.size, PANE_MIN_HEIGHT);
  assert.equal(
    find(resizeStack(stacked, right, "knowledge-window", -1000), "knowledge-window")?.size,
    PANE_MIN_HEIGHT,
  );
});

test("a drag freezes the whole stack at its measured heights, so untouched panes keep their look", () => {
  const three = openPane(stacked, "terminal", { kind: "terminal" });
  const next = resizeStack(three, [{ id: "terminal", height: 200 }, ...right], "knowledge-window", -50);
  assert.deepEqual(
    panesIn(next, "right").map((p) => p.size),
    [200, 350, 350],
  );
  assert.equal(resizeStack(three, right, "agents", 10), three);
});

test("double-click reset clears one area's sizes only", () => {
  const sized = resizeStack(stacked, right, "knowledge-window", 100);
  const reset = resetStack(sized, "right");
  assert.deepEqual(
    panesIn(reset, "right").map((p) => p.size),
    [undefined, undefined],
  );
  assert.deepEqual(resetStack(sized, "left"), sized);
});

test("sizes persist with the layout, and a pane that changes column drops its size", () => {
  const sized = resizeStack(stacked, right, "knowledge-window", 100);
  assert.deepEqual(parsePanes(JSON.stringify(sized)), sized);
  assert.equal(find(movePane(sized, "agents", "left"), "agents")?.size, undefined);
  const bad = sized.map((p) => (p.id === "agents" ? { ...p, size: -3 } : p));
  assert.equal(find(parsePanes(JSON.stringify(bad)), "agents")?.size, undefined);
});

test("a new tool opens at the top of the right column, pushing the others down", () => {
  const one = openPane(DEFAULT_PANES, "terminal", { kind: "terminal" });
  const two = openPane(one, "diff", { kind: "diff" });
  assert.deepEqual(
    panesIn(two, "right").map((pane) => pane.id),
    ["diff", "terminal", ...panesIn(DEFAULT_PANES, "right").map((pane) => pane.id)],
  );
  // Reopening an open one keeps its place.
  assert.deepEqual(panesIn(openPane(two, "terminal"), "right"), panesIn(two, "right"));
});

test("pane zoom multiplies per pane, clamps, resets, and saves only when not 100%", () => {
  const zoomed = zoomPane(stacked, "knowledge-window", 1.5);
  assert.equal(find(zoomed, "knowledge-window")?.zoom, 1.5);
  assert.equal(find(zoomed, "agents")?.zoom, undefined);
  assert.equal(find(zoomPane(zoomed, "knowledge-window", 10), "knowledge-window")?.zoom, PANE_ZOOM.max);
  assert.equal(find(zoomPane(zoomed, "knowledge-window", 0.01), "knowledge-window")?.zoom, PANE_ZOOM.min);
  assert.equal("zoom" in (find(zoomPane(zoomed, "knowledge-window", 0), "knowledge-window") ?? {}), false);
  const back = zoomPane(zoomPane(DEFAULT_PANES, "chat", 1.1), "chat", 1 / 1.1);
  assert.equal("zoom" in (find(back, "chat") ?? {}), false);
  assert.deepEqual(parsePanes(JSON.stringify(zoomed)), zoomed);
  const bad = zoomed.map((p) => (p.id === "knowledge-window" ? { ...p, zoom: 99 } : p));
  assert.equal(find(parsePanes(JSON.stringify(bad)), "knowledge-window")?.zoom, undefined);
});

test("the right sidebar can open as one empty pane", () => {
  const next = openPane(EMPTY_PROJECT_PANES, "empty", { kind: "empty" });
  assert.deepEqual(ids(next, "right"), ["empty"]);
  assert.equal(find(next, "empty")?.minimized, false);
});
