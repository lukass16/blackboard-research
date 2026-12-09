/** The desktop shell's door into the page (`desktop/src/preload.cts`). Absent in a plain browser. */
import type { Environment, Machine, RosterSummary, RosterVersion } from "@lilac/core/remote-wire";

export type Progress = { questions: number; open: number; findings: number };

/** A project on another environment: which one, whether it is online, and the folder there. */
export type RemoteProject = { environment: string; name: string; online: boolean; path: string };

/**
 * A saved project. `color` is one of `palette`; `lastOpened` is unset until its first open. A project on
 * another environment has `remote`, and its `path` is a key (`remote:<environment>:<folder>`), not a local path.
 */
export type Project = {
  path: string;
  name: string;
  color: string;
  /** Hidden from the main list; its folder and `.lilac` data are kept. */
  archived?: boolean;
  lastOpened?: number;
  missing: boolean;
  progress: Progress;
  remote?: RemoteProject;
};

export type HomeState = { projects: Project[]; palette: string[]; current?: string };

/** One optional agent CLI. Mirrors `desktop/src/tools.ts`. A missing tool never blocks the home screen. */
export type ToolReport = {
  id: "claude" | "codex" | "opencode";
  label: string;
  installed: boolean;
  /** Plan login. Null when the CLI is missing or has no subscription login (OpenCode). */
  loggedIn: boolean | null;
  login?: "claude" | "codex";
};

/**
 * Open-like calls resolve with `error` text when they fail; a cancelled dialog is a plain success.
 * `notProject` is a folder without a `lilac.toml`: nothing was opened, the UI should ask first.
 */
export type Outcome = { error?: string; notProject?: string };

/**
 * An HTML file opened from outside the app (Finder, a command line). With `rel` it is a file of the open
 * project, and the workspace shows it. Without, the viewer shows `html` (or `error`). `seq` counts opens.
 */
export type Opened = { name: string; seq: number; rel?: string; html?: string; error?: string };

export type Bridge = {
  platform: string;
  /** Set when this window is attached to an existing core (`LILAC_CORE_URL`) instead of running its own. */
  coreUrl?: string;
  state(): Promise<HomeState>;
  open(path: string): Promise<Outcome>;
  /** Claude Code, Codex, and OpenCode: installed and logged in. */
  tools(): Promise<ToolReport[]>;
  openFolder(): Promise<Outcome>;
  /** A folder to grant, without opening it as a project. Absent in a browser. Cancelled is `{}`. */
  pickFolder?(): Promise<{ path?: string; error?: string }>;
  // Add the starter `lilac.toml` to a plain folder and open it.
  setup(path: string): Promise<Outcome>;
  /**
   * Create a project named `name` inside `parent` (the default parent when absent), then open it. A `roster`
   * (an account roster's name) starts it with that team.
   */
  create(name: string, parent?: string, roster?: string): Promise<Outcome>;
  /** Desktop only: the account's saved rosters. `error` when signed out or offline. */
  rosters?(): Promise<{ rosters?: RosterSummary[]; error?: string }>;
  /** Desktop only: a roster's saved versions, newest first. */
  rosterVersions?(name: string): Promise<{ versions?: RosterVersion[]; error?: string }>;
  /** Desktop only: save a copy under a free name. Answers the new name. */
  duplicateRoster?(name: string): Promise<{ name?: string; error?: string }>;
  deleteRoster?(name: string): Promise<{ error?: string }>;
  /** Desktop only: make an old version the newest. */
  restoreRoster?(name: string, version: number): Promise<{ error?: string }>;
  /** Desktop only: the folder new projects go in by default. */
  projectsParent?(): Promise<string>;
  /** Desktop only: the native folder picker for a project's location. Cancelled is `undefined`. */
  pickParent?(): Promise<string | undefined>;
  /** Desktop only: the folder `create(name, parent)` would make, or `undefined` for an invalid name. */
  projectPath?(parent: string, name: string): Promise<string | undefined>;
  /** Desktop only: highlight the folder in the system file manager. No-op when absent. */
  reveal?(path: string): Promise<void>;
  // Why the core process died on its own, if it did. `undefined` while it runs.
  coreError(): Promise<string | undefined>;
  /** A card's look. The folder is never renamed. */
  editProject(path: string, look: { color?: string; name?: string }): Promise<void>;
  archive(path: string, archived: boolean): Promise<void>;
  /** Deletes the project's `.lilac` folder and drops it from the list. Never other files. */
  remove(path: string): Promise<void>;
  close(): Promise<void>;
  /** The file opened from outside, if any. Desktop only. */
  opened?(): Promise<Opened | undefined>;
  /** Called when another file is opened from outside. Returns the unsubscribe. Desktop only. */
  onOpened?(listener: () => void): () => void;
  /** Called when a View > Layout menu item is chosen. Returns the unsubscribe. Desktop only. */
  onLayout?(listener: (action: LayoutAction) => void): () => void;
  /** Desktop only: save the opened file with its marks. Writes that one file and nothing else. */
  saveOpened?(html: string): Promise<{ error?: string }>;
  /** Desktop only: open the viewed file in Lilac. `choose` means no known project holds it, so ask for one. */
  openInLilac?(): Promise<Outcome & { choose?: boolean }>;
  /** Desktop only: put the viewed file in a known project's `artefacts/` (copied or hard-linked) and open it there. */
  addToProject?(dir: string, mode: "copy" | "link"): Promise<Outcome>;
  /** Done with the viewer: back to the project list. Desktop only. */
  closeViewer?(): Promise<void>;
  /** Absolute path for a dropped or picked file. Absent in a plain browser, so the page uploads bytes. */
  pathForFile?(file: File): string | undefined;

  // Accounts and environments. Desktop only. The machine token stays in the shell.
  /** Which server, and whether this computer is signed in to it. */
  account?(): Promise<{ server: string; signedIn: boolean }>;
  /** Opens the browser on the approval page; the code is shown beside it. */
  signIn?(): Promise<{ userCode?: string; verificationUrl?: string; error?: string }>;
  /** Resolves when the browser approval arrives (or fails). */
  signInWait?(): Promise<{ error?: string }>;
  signOut?(): Promise<{ error?: string }>;
  /** Set the server address; empty goes back to Lilac's own. */
  setServer?(url?: string): Promise<{ error?: string }>;
  environments?(): Promise<{ environments?: Environment[]; machines?: Machine[]; error?: string }>;
  revoke?(id: string): Promise<{ error?: string }>;
  openRemote?(project: RemoteProject): Promise<Outcome>;
  /** A new project on an environment: a git URL clones it, anything else is a name. Then opens it. */
  createRemote?(environment: string, nameOrUrl: string): Promise<Outcome>;
  /**
   * A one-time relay address for the next connection when the open project is remote, else `undefined`.
   * `lastClose` is how the previous connection ended. Rejects when the project cannot be reached.
   */
  streamUrl?(lastClose?: { code: number; reason: string }): Promise<string | undefined>;
};

/** The View > Layout menu actions; the page runs them like their keyboard shortcuts. */
export type LayoutAction = "reset" | "toggleSidebar" | "toggleWorkspace";

declare global {
  interface Window {
    lilac?: Bridge;
  }
}
