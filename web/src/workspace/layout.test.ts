import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CHAT_MIN,
  fitShell,
  GUTTER,
  layoutKey,
  type PaneWish,
  paneDragMax,
  parseLayout,
  SIDEBAR_WIDTH,
  togglePane,
  WORKSPACE_WIDTH,
  workspaceWishReopenForHeader,
} from "./layout";

function stored(extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    version: 1,
    projectId: "/proj",
    sidebar: { width: 280, open: true },
    workspaceWidth: 700,
    ...extra,
  });
}

test("the key is the project, and a mismatched version or project is dropped", () => {
  assert.equal(layoutKey("/proj"), "lilac.layout./proj");
  assert.equal(parseLayout(stored(), "/other"), undefined);
  assert.equal(parseLayout(stored({ version: 2 }), "/proj"), undefined);
  assert.equal(parseLayout("not json", "/proj"), undefined);
  assert.equal(parseLayout(stored({ sidebar: null }), "/proj"), undefined);
});

test("a valid layout keeps its sidebar width and drops a width outside the range", () => {
  const layout = parseLayout(stored(), "/proj");
  assert.equal(layout?.sidebar.width, 280);
  assert.equal(layout?.workspaceWidth, 700);
  assert.equal(layout?.workspaceOpen, true);
  assert.equal(parseLayout(stored({ sidebar: { width: 9999, open: true } }), "/proj")?.sidebar.width, 240);
  assert.equal(parseLayout(stored({ sidebar: { width: 280, open: false } }), "/proj")?.sidebar.open, false);
  assert.equal(parseLayout(stored({ workspaceOpen: false }), "/proj")?.workspaceOpen, false);
});

const wish = (width: number, open = true, reveal = false): PaneWish => ({ open, width, reveal });

test("a wide shell keeps both panes, and 1000 clamps the workspace so the chat keeps its minimum", () => {
  const wide = fitShell(1400, wish(SIDEBAR_WIDTH.initial), wish(WORKSPACE_WIDTH.initial));
  assert.equal(wide.sidebar.place, "inline");
  assert.equal(wide.sidebar.width, 240);
  assert.equal(wide.workspace.place, "inline");
  assert.equal(wide.workspace.width, 640);
  assert.equal(wide.chatWidth, 1400 - 240 - GUTTER - 640 - GUTTER);
  assert.equal(wide.headerOverflow, false);

  const clamped = fitShell(1000, wish(240), wish(640));
  assert.equal(clamped.sidebar.place, "inline");
  assert.equal(clamped.sidebar.width, 240);
  assert.equal(clamped.workspace.place, "inline");
  assert.equal(clamped.workspace.width, 1000 - 240 - GUTTER - CHAT_MIN - GUTTER);
  assert.equal(clamped.chatWidth, CHAT_MIN);
  // The chat is at its minimum, so the header toggles fold up. They return once the right pane leaves.
  assert.equal(clamped.headerOverflow, true);
});

test("760 drops the right pane, 560 drops the sidebar, and 420 folds the header toggles", () => {
  const medium = fitShell(760, wish(240), wish(640));
  assert.equal(medium.sidebar.place, "inline");
  assert.equal(medium.sidebar.width, 240);
  assert.equal(medium.workspace.place, "closed");
  assert.equal(medium.workspace.fits, false);
  assert.equal(medium.headerOverflow, false);

  const revealed = fitShell(760, wish(240), wish(640, true, true));
  assert.equal(revealed.workspace.place, "overlay");
  assert.ok(revealed.workspace.width <= 760 - 48);
  assert.equal(revealed.sidebar.place, "inline");

  const narrow = fitShell(560, wish(240), wish(640));
  assert.equal(narrow.sidebar.place, "closed");
  assert.equal(narrow.sidebar.fits, false);
  assert.equal(narrow.workspace.place, "closed");
  assert.equal(narrow.chatWidth, 560);
  assert.equal(narrow.headerOverflow, false);

  const tight = fitShell(420, wish(240), wish(640));
  assert.equal(tight.sidebar.place, "closed");
  assert.equal(tight.workspace.place, "closed");
  assert.equal(tight.chatWidth, 420);
  assert.equal(tight.headerOverflow, true);
});

test("a header window chip reopens a collapsed right pane", () => {
  const wish = { open: false, width: 640, reveal: false };
  assert.deepEqual(workspaceWishReopenForHeader("closed", wish), {
    open: true,
    width: 640,
    reveal: true,
  });
  assert.equal(workspaceWishReopenForHeader("inline", wish), undefined);
  assert.equal(workspaceWishReopenForHeader("overlay", wish), undefined);
});

test("a pane the user closed stays closed when there is room, and the toggle remembers an overlay dismiss", () => {
  const closed = fitShell(1400, wish(240, false), wish(640));
  assert.equal(closed.sidebar.place, "closed");
  assert.equal(closed.workspace.place, "inline");
  assert.equal(closed.workspace.width, 640);

  const opened = togglePane(wish(240, false), "closed");
  assert.deepEqual(opened, { open: true, width: 240, reveal: true });
  const dismissed = togglePane({ open: true, width: 640, reveal: true }, "overlay");
  assert.equal(dismissed.open, true);
  assert.equal(dismissed.reveal, false);
  const collapsed = togglePane(wish(240), "inline");
  assert.equal(collapsed.open, false);
  assert.equal(collapsed.reveal, false);
});

test("a drag cannot push the chat under its minimum or the overlay off the shell", () => {
  assert.equal(paneDragMax(1000, "inline", 240, WORKSPACE_WIDTH), 1000 - 240 - GUTTER - GUTTER - CHAT_MIN);
  assert.equal(paneDragMax(0, "inline", 0, WORKSPACE_WIDTH), WORKSPACE_WIDTH.max);
  const overlay = paneDragMax(420, "overlay", 0, WORKSPACE_WIDTH);
  assert.ok(overlay <= 420 - 48);
  assert.ok(overlay >= WORKSPACE_WIDTH.min);
});
