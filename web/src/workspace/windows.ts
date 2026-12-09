import { codeword } from "@lilac/core/protocol";

// Tools (terminal, changes, project…) are panes of the one layout (panes.ts). This file is the pure side of
// them: kinds, ids and titles, so the rules are unit-tested without React. WindowViews.tsx maps kind → view.

/** What a window shows. The params are everything needed to rebuild its view, never its contents. */
export type WindowParams =
  | { kind: "file"; path: string }
  | { kind: "diff"; path?: string }
  | { kind: "terminal" }
  | { kind: "project" }
  | { kind: "agents" }
  | { kind: "rosterWindow" }
  | { kind: "knowledge" }
  | { kind: "runs" }
  | { kind: "runLog"; id: string; title?: string }
  | { kind: "question"; id: string; item?: string; title?: string }
  // The research report of the question task `code`.
  | { kind: "report"; code: string }
  // The brief of the task `code`: what it means, in five parts.
  | { kind: "brief"; code: string }
  // What the project has used, or the task `code`.
  | { kind: "cost"; code?: string }
  | { kind: "research" }
  | { kind: "map" }
  | { kind: "sources" }
  // The one viewer: artefacts and PDFs, each a tab (`tabs`); `active` is the one shown, none shows the list
  // of artefacts. Placed in the sidebar or the centre (artefacts/placement.ts).
  | { kind: "artefact"; tabs?: string[]; active?: string }
  // The right sidebar, before any window is chosen.
  | { kind: "empty" }
  // A saved window whose kind is unknown, or whose file is gone. It shows an empty state.
  | { kind: "missing"; title: string; hint: string };

export type WindowKind = WindowParams["kind"];

// `about` is the one-line explanation the window launcher shows on hover.
const KINDS: Record<WindowKind, { title: string; about?: string; experimental?: boolean }> = {
  file: { title: "File" },
  diff: { title: "Changes", about: "What changed in the project's files since the last commit." },
  // A run log is the Runs window's document, so it hides with Runs.
  runLog: { title: "Run", experimental: true },
  question: { title: "Question", experimental: true },
  report: { title: "Report" },
  brief: { title: "Brief" },
  cost: { title: "Cost" },
  terminal: { title: "Terminal", about: "A shell in the project folder." },
  runs: { title: "Runs", about: "The project's experiment runs and their logs.", experimental: true },
  project: { title: "Project", about: "The project's goal, settings and skills." },
  agents: { title: "Agent graph", about: "Who talks to whom in the channel, drawn live." },
  // Opened from the Agents header, not listed in the launcher.
  rosterWindow: {
    title: "Roster",
    about: "The project's team, the saved roster it came from, and its history.",
  },
  knowledge: {
    title: "Knowledge",
    about: "The project's reading graphs: browse them and give them to agents.",
  },
  research: {
    title: "Research",
    about: "The research questions the agents are pursuing.",
    experimental: true,
  },
  map: { title: "Map", about: "A map of the project's ideas and how they connect.", experimental: true },
  sources: { title: "Sources", about: "The papers and links the agents have read.", experimental: true },
  artefact: {
    title: "Artefacts",
    about: "The agents' reports and pages, and the project's PDFs, one tab each.",
  },
  empty: { title: "" },
  missing: { title: "Missing" },
};

/** Unfinished window. Header toggles, shortcuts, and restored layouts omit it until Experimental is on. */
export const isExperimentalKind = (kind: WindowKind) => KINDS[kind].experimental === true;

export const isWindowKind = (kind: string): kind is WindowKind => kind in KINDS;

/**
 * Shell, diff, and run logs are a code workspace. This site is a chat, so the launcher and
 * `openWindow` leave them out. The views stay in the code for the kinds a saved layout might name.
 */
const HIDDEN_KINDS = new Set<WindowKind>(["terminal", "diff", "runs", "runLog"]);

export const isHiddenKind = (kind: WindowKind) => HIDDEN_KINDS.has(kind);

/** The windows the launcher lists, in order. Experimental ones appear only when that pref is on. */
const TOGGLES: WindowParams[] = [
  { kind: "project" },
  { kind: "agents" },
  { kind: "knowledge" },
  { kind: "artefact" },
];

export const windowAbout = (kind: WindowKind) => KINDS[kind].about;

/** No rarer windows on this site. The launcher lists the chat workspace only. */
export const MORE_WINDOWS: readonly WindowKind[] = [];

export const toggleWindows = (experimental: boolean) =>
  TOGGLES.filter(({ kind }) => !isHiddenKind(kind) && (experimental || !KINDS[kind].experimental));

/** First-time right sidebar: project overview on top, agents graph underneath. A saved layout replaces this. */
const DEFAULT_LAYOUT: WindowParams[] = [{ kind: "project" }, { kind: "agents" }];

export const defaultLayoutWindows = (experimental: boolean) =>
  DEFAULT_LAYOUT.filter(({ kind }) => experimental || !isExperimentalKind(kind));

const basename = (path: string) => path.split("/").pop() ?? path;

/** Identity of a window: opening the same id again focuses it. Files, runs, questions, reports and briefs get one each. */
export function windowId(params: WindowParams): string {
  if (params.kind === "file") return `file:${params.path}`;
  if (params.kind === "runLog") return `run:${params.id}`;
  if (params.kind === "question") return `question:${params.id}`;
  if (params.kind === "report") return `report:${params.code}`;
  if (params.kind === "brief") return `brief:${params.code}`;
  if (params.kind === "cost") return params.code ? `cost:${params.code}` : "cost";
  // The sidebar already has a "knowledge" section; the window must not share its id, or it would take it over.
  if (params.kind === "knowledge") return "knowledge-window";
  return params.kind;
}

/** The label on a window's tab or title header. */
export function windowLabel(params: WindowParams): string {
  if (params.kind === "file") return basename(params.path);
  if (params.kind === "diff") return params.path ? `Changes · ${basename(params.path)}` : "Changes";
  if (params.kind === "missing") return params.title;
  if (params.kind === "runLog" || params.kind === "question") return params.title ?? KINDS[params.kind].title;
  if (params.kind === "report") return `Report · ${codeword(params.code)}`;
  if (params.kind === "brief") return `Brief · ${codeword(params.code)}`;
  if (params.kind === "cost") return params.code ? `Cost · ${codeword(params.code)}` : "Cost";
  return KINDS[params.kind].title;
}

export type ViewerTabs = Extract<WindowParams, { kind: "artefact" }>;

/** Shows `path` in the viewer: its tab when already open, else a new last tab. */
export function openViewerTab(viewer: ViewerTabs | undefined, path: string): ViewerTabs {
  const tabs = viewer?.tabs ?? [];
  return { kind: "artefact", tabs: tabs.includes(path) ? tabs : [...tabs, path], active: path };
}

/** Closes `path`'s tab; a closed active tab hands over to its right neighbour (else left). None left: undefined. */
export function closeViewerTab(viewer: ViewerTabs, path: string): ViewerTabs | undefined {
  const tabs = viewer.tabs ?? [];
  const index = tabs.indexOf(path);
  const rest = tabs.filter((tab) => tab !== path);
  if (rest.length === 0) return undefined;
  const active = viewer.active === path ? rest[Math.min(index, rest.length - 1)] : viewer.active;
  return { kind: "artefact", tabs: rest, active };
}

/** A tool pane that is open right now, oldest first. */
export type OpenWindow = {
  id: string;
  kind: WindowKind;
};
