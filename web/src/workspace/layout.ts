// Saved side columns, per project. Pure: no React, no localStorage, so the rules are unit-tested
// on their own. The hook in use-layout.ts does the saving (debounced) and the restoring.

export const LAYOUT_VERSION = 1;

/** Column sizes the shell and a restored layout both clamp to. */
export const SIDEBAR_WIDTH = { initial: 240, min: 160, max: 420 };
export const WORKSPACE_WIDTH = { initial: 640, min: 280, max: 1200 };

/** Width of a column resize handle. */
export const GUTTER = 4;

/** The chat never goes below this while a side pane is still in the row. */
export const CHAT_MIN = 320;

/**
 * Below the sidebar breakpoint the chat keeps at least this much, which is why
 * the sidebar leaves before the chat is squeezed to `CHAT_MIN`.
 */
export const CHAT_COMFORT = 400;

/** Header window toggles fold into one menu once the chat column is narrower. */
export const HEADER_MENU_BELOW = 480;

/**
 * The right pane leaves the row once the default sidebar, a minimum workspace,
 * and the chat minimum no longer fit. Below this it can only return as an overlay.
 */
export const WORKSPACE_BREAK = SIDEBAR_WIDTH.initial + GUTTER + CHAT_MIN + GUTTER + WORKSPACE_WIDTH.min;

/** The sidebar leaves once it cannot stay at its minimum beside a comfortable chat. */
export const SIDEBAR_BREAK = SIDEBAR_WIDTH.min + GUTTER + CHAT_COMFORT;

/** Where a side pane is drawn. `overlay` floats over the chat; `closed` takes no space. */
export type PanePlace = "inline" | "overlay" | "closed";

/**
 * What the user asked for. `open` is saved with the project. `reveal` is not:
 * it only shows an overlay while the pane cannot sit in the row.
 */
export type PaneWish = {
  open: boolean;
  width: number;
  reveal: boolean;
};

export type PaneFit = {
  place: PanePlace;
  /** Applied width. 0 when the pane is closed. */
  width: number;
  /** The pane would sit in the row at this shell width when open. */
  fits: boolean;
};

export type ShellFit = {
  sidebar: PaneFit;
  workspace: PaneFit;
  chatWidth: number;
  headerOverflow: boolean;
};

const clampWidth = (value: number, bounds: { min: number; max: number }) =>
  Math.min(bounds.max, Math.max(bounds.min, Number.isFinite(value) ? value : bounds.min));

/**
 * Shrink the right pane first, then the sidebar, until the chat is at least `chatFloor`.
 * Returns nothing when the floor cannot be kept.
 */
function fitInline(
  shell: number,
  sideOn: boolean,
  workOn: boolean,
  sideWish: number,
  workWish: number,
  chatFloor: number,
): { side: number; work: number } | undefined {
  let side = sideOn ? clampWidth(sideWish, SIDEBAR_WIDTH) : 0;
  let work = workOn ? clampWidth(workWish, WORKSPACE_WIDTH) : 0;
  const gutters = (sideOn ? GUTTER : 0) + (workOn ? GUTTER : 0);
  const chat = () => shell - side - work - gutters;
  if (workOn && chat() < chatFloor) {
    work -= Math.min(Math.max(0, work - WORKSPACE_WIDTH.min), chatFloor - chat());
  }
  if (sideOn && chat() < chatFloor) {
    side -= Math.min(Math.max(0, side - SIDEBAR_WIDTH.min), chatFloor - chat());
  }
  if (chat() < chatFloor) return undefined;
  if ((sideOn && side < SIDEBAR_WIDTH.min) || (workOn && work < WORKSPACE_WIDTH.min)) return undefined;
  return { side, work };
}

/** Overlay width stays inside the shell, with a strip of chat left beside it. */
function overlayWidth(wish: number, bounds: { min: number; max: number }, shell: number) {
  const wanted = clampWidth(wish, bounds);
  const room = shell - 48;
  if (room >= bounds.min) return Math.min(wanted, room);
  return Math.min(wanted, Math.max(0, shell));
}

function resolvePane(
  wish: PaneWish,
  inline: number,
  bounds: { min: number; max: number },
  shell: number,
): PaneFit {
  if (!wish.open) return { place: "closed", width: 0, fits: false };
  if (inline > 0) return { place: "inline", width: inline, fits: true };
  if (wish.reveal) return { place: "overlay", width: overlayWidth(wish.width, bounds, shell), fits: false };
  return { place: "closed", width: 0, fits: false };
}

/**
 * Fit the shell. A closed wish stays closed. An open wish is inline while the
 * chat can keep its minimum (the right pane gives way first), and an overlay
 * only while `reveal` is set. A width of 0 means the shell has not been measured.
 */
export function fitShell(shellWidth: number, sidebar: PaneWish, workspace: PaneWish): ShellFit {
  if (!(shellWidth > 0)) {
    return {
      sidebar: resolvePane(
        sidebar,
        sidebar.open ? clampWidth(sidebar.width, SIDEBAR_WIDTH) : 0,
        SIDEBAR_WIDTH,
        0,
      ),
      workspace: resolvePane(
        workspace,
        workspace.open ? clampWidth(workspace.width, WORKSPACE_WIDTH) : 0,
        WORKSPACE_WIDTH,
        0,
      ),
      chatWidth: 0,
      headerOverflow: false,
    };
  }

  // The sidebar stays in the row through the smaller breakpoint. The right pane
  // leaves earlier, unless the sidebar is already closed and the workspace still fits alone.
  const sidebarInline = sidebar.open && shellWidth >= SIDEBAR_BREAK;
  const workspaceAlone = WORKSPACE_WIDTH.min + GUTTER + CHAT_MIN;
  const workspaceInline =
    workspace.open && (sidebarInline ? shellWidth >= WORKSPACE_BREAK : shellWidth >= workspaceAlone);

  let side = 0;
  let work = 0;
  if (sidebarInline && workspaceInline) {
    const both = fitInline(shellWidth, true, true, sidebar.width, workspace.width, CHAT_MIN);
    side = both?.side ?? 0;
    work = both?.work ?? 0;
  } else if (sidebarInline) {
    side = fitInline(shellWidth, true, false, sidebar.width, workspace.width, CHAT_MIN)?.side ?? 0;
  } else if (workspaceInline) {
    work = fitInline(shellWidth, false, true, sidebar.width, workspace.width, CHAT_MIN)?.work ?? 0;
  }

  const sidebarFit = resolvePane(sidebar, side, SIDEBAR_WIDTH, shellWidth);
  const workspaceFit = resolvePane(workspace, work, WORKSPACE_WIDTH, shellWidth);
  const chatWidth = Math.max(
    0,
    shellWidth -
      (sidebarFit.place === "inline" ? sidebarFit.width + GUTTER : 0) -
      (workspaceFit.place === "inline" ? workspaceFit.width + GUTTER : 0),
  );
  return {
    sidebar: sidebarFit,
    workspace: workspaceFit,
    chatWidth,
    headerOverflow: chatWidth < HEADER_MENU_BELOW,
  };
}

/** The title-bar button (and its shortcut). Closing an overlay does not forget that the user wants it open. */
export function togglePane(wish: PaneWish, place: PanePlace): PaneWish {
  if (place === "inline") return { ...wish, open: false, reveal: false };
  if (place === "overlay") return { ...wish, reveal: false };
  return { ...wish, open: true, reveal: true };
}

/**
 * Chat header window chips while the right pane is closed. Reopen the pane (same wish as the title-bar
 * toggle) instead of toggling dockview behind an inert workspace.
 */
export function workspaceWishReopenForHeader(place: PanePlace, wish: PaneWish): PaneWish | undefined {
  if (place !== "closed") return undefined;
  return togglePane(wish, "closed");
}

/** Largest width a drag may apply without pushing the chat under its minimum or the pane off-screen. */
export function paneDragMax(
  shellWidth: number,
  place: PanePlace,
  otherInline: number,
  bounds: { min: number; max: number },
): number {
  if (!(shellWidth > 0)) return bounds.max;
  if (place === "overlay") {
    const room = shellWidth > 48 ? shellWidth - 48 : shellWidth;
    return Math.min(bounds.max, Math.max(bounds.min, room));
  }
  const gutters = GUTTER + (otherInline > 0 ? GUTTER : 0);
  const room = shellWidth - otherInline - gutters - CHAT_MIN;
  return Math.min(bounds.max, Math.max(bounds.min, room));
}

/** What is stored under `lilac.layout.<projectId>`: the two side columns. The panes are stored apart (panes.ts). */
export type PersistedLayout = {
  version: 1;
  projectId: string;
  sidebar: { width: number; open: boolean };
  workspaceWidth: number;
  /** Absent on layouts saved before the right pane could collapse; those stay open. */
  workspaceOpen?: boolean;
};

export const layoutKey = (projectId: string) => `lilac.layout.${projectId}`;

const clamp = (value: unknown, min: number, max: number, fallback: number) =>
  typeof value === "number" && value >= min && value <= max ? value : fallback;

/** Parse a stored layout. A different version, project, or shape is dropped, so old data never crashes a load. */
export function parseLayout(raw: string | null, projectId: string): PersistedLayout | undefined {
  if (!raw) return undefined;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!data || typeof data !== "object") return undefined;
  const layout = data as Partial<PersistedLayout>;
  if (layout.version !== LAYOUT_VERSION || layout.projectId !== projectId) return undefined;
  const sidebar = layout.sidebar;
  if (!sidebar || typeof sidebar !== "object") return undefined;
  const width = clamp(sidebar.width, SIDEBAR_WIDTH.min, SIDEBAR_WIDTH.max, SIDEBAR_WIDTH.initial);
  return {
    version: LAYOUT_VERSION,
    projectId,
    sidebar: { width, open: sidebar.open !== false },
    workspaceWidth: clamp(
      layout.workspaceWidth,
      WORKSPACE_WIDTH.min,
      WORKSPACE_WIDTH.max,
      WORKSPACE_WIDTH.initial,
    ),
    workspaceOpen: layout.workspaceOpen !== false,
  };
}
