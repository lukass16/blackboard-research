// The pane layout: every window of the app (the channel, the agent and file lists, and each open tool) is
// one pane, and this says which area holds it. The Channel is fixed in the centre. Pure (no React, no localStorage), so the rules are
// unit-tested on their own. Panes never move by dragging (only their boundaries do); every move is one of
// the functions below.
import { defaultLayoutWindows, isWindowKind, type WindowParams, windowId, windowLabel } from "./windows";

/** A built-in pane id, or the `windowId` of a tool (`terminal`, `file:a.md`…). */
export type PaneId = string;

/**
 * `main` is the centre: it always holds the Channel and nothing else. Other panes overlay it (a full-window
 * expand) but never replace it. The sides stack their panes top to bottom.
 */
export type Area = "left" | "main" | "right";
const AREAS: readonly Area[] = ["left", "main", "right"];

/**
 * `params` says what a tool pane shows. Built-in panes have none. `size` is the pane's share of its side
 * area's height: the open panes of an area split it in proportion to their sizes (the height each had when
 * last dragged, in px). Absent until the user drags a boundary in that area, and the centre pane never has one.
 */
export type PaneState = {
  id: PaneId;
  area: Area;
  minimized: boolean;
  params?: WindowParams;
  size?: number;
  /** The pane's own content zoom (pinch, Cmd/Ctrl + wheel or +/−/0). Absent at 100%. */
  zoom?: number;
};

/**
 * Array order is the stacking order inside an area. A pane that is not in the array is closed. With the
 * column widths in layout.ts this is the whole split tree: a row of three columns, each side a vertical stack.
 */
export type PaneLayout = PaneState[];

/** A stacked pane never drags below this height, so it cannot vanish behind its neighbour. */
export const PANE_MIN_HEIGHT = 96;

/** How far a pane's content zooms out and in. */
export const PANE_ZOOM = { min: 0.5, max: 2.5 };

/**
 * Multiplies a pane's zoom by `factor` (0 resets it), clamped to `PANE_ZOOM`. Back at 100% the key goes, so a
 * pane nobody zoomed saves as it always did. Restore default layout drops every zoom with the rest.
 */
export function zoomPane(layout: PaneLayout, id: PaneId, factor: number): PaneLayout {
  return layout.map((item) => {
    if (item.id !== id) return item;
    const { zoom, ...rest } = item;
    const next = factor === 0 ? 1 : Math.min(PANE_ZOOM.max, Math.max(PANE_ZOOM.min, (zoom ?? 1) * factor));
    // Rounded so repeated steps land back on exactly 100%.
    const rounded = Math.round(next * 100) / 100;
    return rounded === 1 ? rest : { ...rest, zoom: rounded };
  });
}

export const BUILTIN_TITLES = {
  roster: "Agents",
  threads: "Threads",
  files: "Files",
  artefacts: "Artefacts",
  knowledge: "Knowledge",
  chat: "Channel",
} as const;
const isBuiltin = (id: string): id is keyof typeof BUILTIN_TITLES => id in BUILTIN_TITLES;

export const paneTitle = (item: PaneState) =>
  item.params ? windowLabel(item.params) : BUILTIN_TITLES[item.id as keyof typeof BUILTIN_TITLES];

const make = (id: PaneId, area: Area, params?: WindowParams): PaneState => ({
  id,
  area,
  minimized: false,
  params,
});

/** Today's layout: agents, threads, files and artefacts on the left, the channel in the centre, project and agent graph right. */
export const DEFAULT_PANES: PaneLayout = [
  make("roster", "left"),
  make("threads", "left"),
  make("files", "left"),
  make("artefacts", "left"),
  make("knowledge", "left"),
  make("chat", "main"),
  ...defaultLayoutWindows(false).map((params) => make(windowId(params), "right", params)),
];

/** An empty project (nothing saved): the left sections folded, the channel in the centre, no tool windows. */
export const EMPTY_PROJECT_PANES: PaneLayout = [
  ...DEFAULT_PANES.filter((item) => item.area === "left").map((item) => ({ ...item, minimized: true })),
  make("chat", "main"),
];

export const panesKey = (projectId: string) => `lilac.panes.${projectId}`;

export const panesIn = (layout: PaneLayout, area: Area) => layout.filter((item) => item.area === area);

export const mainPane = (layout: PaneLayout) => panesIn(layout, "main")[0];

// Where a pane lives when it is opened or sent home: tools on the right, the lists on the left.
/**
 * The left sidebar's own sections. They always sit in the left column and only fold, so their headers
 * carry no pane controls (no fill-the-window, actions menu or close).
 */
export const isSidebarSection = (id: PaneId) =>
  id === "roster" || id === "threads" || id === "files" || id === "artefacts" || id === "knowledge";

const homeArea = (id: PaneId, params?: WindowParams): Area =>
  id === "chat" ? "main" : params ? "right" : "left";

// `size: undefined` in a change removes the key, so a saved layout round-trips exactly.
const patch = (layout: PaneLayout, id: PaneId, change: Partial<PaneState>) =>
  layout.map((item) => {
    if (item.id !== id) return item;
    const { size, ...next } = { ...item, ...change };
    return size === undefined ? next : { ...next, size };
  });

// Takes the pane out and appends it, so a moved pane lands at the bottom of its new area.
const toEnd = (layout: PaneLayout, id: PaneId) => [
  ...layout.filter((item) => item.id !== id),
  ...layout.filter((item) => item.id === id),
];

/** Opens a pane: a closed one is added (tools to the right, lists to the left); an open one is restored. */
export function openPane(layout: PaneLayout, id: PaneId, params?: WindowParams): PaneLayout {
  if (!layout.some((item) => item.id === id)) {
    const area = homeArea(id, params);
    // A new tool lands at the top of the right column, pushing the others down. The left column keeps
    // Agents (with the window launcher) on top, so a new list joins it at the bottom.
    const top = area === "right" ? layout.findIndex((item) => item.area === "right") : -1;
    const pane = make(id, area, params);
    return top < 0 ? [...layout, pane] : [...layout.slice(0, top), pane, ...layout.slice(top)];
  }
  return layout.map((item) =>
    item.id === id ? { ...item, minimized: false, params: params ?? item.params } : item,
  );
}

/** Moves a side pane to the other column, below its panes. The Channel never moves. */
export function movePane(layout: PaneLayout, id: PaneId, area: "left" | "right"): PaneLayout {
  const target = layout.find((item) => item.id === id);
  if (!target || target.area === area || target.area === "main" || isSidebarSection(id)) return layout;
  return toEnd(patch(layout, id, { area, minimized: false, size: undefined }), id);
}

/**
 * Drags the boundary under `above` by `delta` px. `heights` are the area's open panes, top to bottom, as
 * measured when the drag began. Only `above` and the pane under it change; both keep `PANE_MIN_HEIGHT`.
 * Every measured pane gets its height as its size, so a stack that was sized by its content keeps its look.
 */
export function resizeStack(
  layout: PaneLayout,
  heights: { id: PaneId; height: number }[],
  above: PaneId,
  delta: number,
): PaneLayout {
  const index = heights.findIndex((item) => item.id === above);
  const top = heights[index];
  const bottom = heights[index + 1];
  if (!top || !bottom) return layout;
  const pair = top.height + bottom.height;
  const topHeight = Math.min(
    Math.max(top.height + delta, PANE_MIN_HEIGHT),
    Math.max(pair - PANE_MIN_HEIGHT, PANE_MIN_HEIGHT),
  );
  const sizes = new Map(heights.map((item) => [item.id, item.height]));
  sizes.set(top.id, topHeight);
  sizes.set(bottom.id, pair - topHeight);
  return layout.map((item) => {
    const size = sizes.get(item.id);
    return size === undefined ? item : { ...item, size };
  });
}

/** Double-click on a boundary: the area's panes drop their sizes and share the height as they did by default. */
export const resetStack = (layout: PaneLayout, area: Area): PaneLayout =>
  panesIn(layout, area).reduce((next, item) => patch(next, item.id, { size: undefined }), layout);

/** Folds a side pane to its header, or unfolds it. The Channel never folds. */
export function toggleMinimized(layout: PaneLayout, id: PaneId): PaneLayout {
  const target = layout.find((item) => item.id === id);
  if (!target || target.area === "main") return layout;
  return patch(layout, id, { minimized: !target.minimized });
}

/** The Channel and the left sidebar's sections (Agents, Files, Artefacts, Knowledge) are always there: they fold, only tools close. */
export const canClose = (id: PaneId) => !isBuiltin(id);

export const closePane = (layout: PaneLayout, id: PaneId): PaneLayout =>
  canClose(id) ? layout.filter((item) => item.id !== id) : layout;

/** Saved params from before PDFs and artefacts shared one viewer: the PDF viewer, or one artefact by `path`. */
function upgradeParams(params: unknown): WindowParams | undefined {
  const old = params as { kind?: string; path?: string; tabs?: string[]; active?: string } | undefined;
  if (old?.kind === "pdfs") return { kind: "artefact", tabs: old.tabs, active: old.active };
  if (old?.kind === "artefact" && old.path) return { kind: "artefact", tabs: [old.path], active: old.path };
  return params as WindowParams | undefined;
}

/**
 * A saved layout, repaired rather than dropped: unknown or repeated panes are skipped, the Channel is put
 * back in the centre (and added if missing), any other pane found there (an old "expand to centre") goes
 * home to its column, and a lost Agents, Files or Artefacts section returns to the left column.
 */
export function parsePanes(raw: string | null): PaneLayout {
  let value: unknown;
  try {
    value = JSON.parse(raw ?? "null");
  } catch {
    return EMPTY_PROJECT_PANES;
  }
  if (!Array.isArray(value) || value.length === 0) return EMPTY_PROJECT_PANES;
  const layout: PaneLayout = [];
  for (const item of value) {
    const { area, minimized, size, zoom, ...saved } = (item ?? {}) as Partial<PaneState>;
    const params = upgradeParams(saved.params);
    // The old PDF viewer pane is the viewer's now.
    const id = saved.id === "pdfs" ? "artefact" : saved.id;
    if (typeof id !== "string" || !AREAS.includes(area as Area) || layout.some((pane) => pane.id === id))
      continue;
    const known = params ? isWindowKind(params.kind) && windowId(params) === id : isBuiltin(id);
    if (!known) continue;
    // The Channel and the sidebar sections have fixed homes; another pane found in the centre goes home.
    const placed: Area =
      id === "chat" || isSidebarSection(id) || area === "main" ? homeArea(id, params) : (area as Area);
    // A size only survives on a pane that stays where it was sized.
    const sized =
      placed === area && placed !== "main" && typeof size === "number" && Number.isFinite(size) && size > 0;
    const zoomed = typeof zoom === "number" && zoom >= PANE_ZOOM.min && zoom <= PANE_ZOOM.max && zoom !== 1;
    layout.push({
      id,
      area: placed,
      minimized: placed !== "main" && placed === area && minimized === true,
      params,
      ...(sized ? { size } : {}),
      ...(zoomed ? { zoom } : {}),
    });
  }
  if (layout.length === 0) return EMPTY_PROJECT_PANES;
  if (!layout.some((item) => item.id === "roster")) layout.unshift(make("roster", "left"));
  // A layout saved before the Threads section existed gets it below Agents.
  if (!layout.some((item) => item.id === "threads"))
    layout.splice(layout.findIndex((item) => item.id === "roster") + 1, 0, make("threads", "left"));
  if (!layout.some((item) => item.id === "files"))
    layout.splice(layout.findIndex((item) => item.id === "threads") + 1, 0, make("files", "left"));
  // A layout saved before the Artefacts section existed gets it below Files.
  if (!layout.some((item) => item.id === "artefacts"))
    layout.splice(layout.findIndex((item) => item.id === "files") + 1, 0, make("artefacts", "left"));
  // A layout saved before the Knowledge section existed gets it below Artefacts.
  if (!layout.some((item) => item.id === "knowledge"))
    layout.splice(layout.findIndex((item) => item.id === "artefacts") + 1, 0, make("knowledge", "left"));
  if (!layout.some((item) => item.id === "chat")) layout.push(make("chat", "main"));
  return layout;
}
