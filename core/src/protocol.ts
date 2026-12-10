import type { SessionUpdate, ToolCallStatus } from "@agentclientprotocol/sdk";
import type { McpPreset } from "./agents/mcp-presets.js";
import type { PermissionLevel, PermissionMode } from "./agents/permission-policy.js";

export type { PermissionLevel, PermissionMode };

/** How far agents may read past the open project. Absent in `lilac.toml` means `project`. */
export const ACCESS_SCOPES = ["project", "folders", "machine"] as const;
export type AccessScope = (typeof ACCESS_SCOPES)[number];

/** Settings view of `[access]`. `project` is the open folder. `dirs` are extra absolute folders. */
export type AccessInfo = {
  scope: AccessScope;
  dirs: string[];
  project: string;
};

import type { Placement } from "./context/provider.js";
import type { GraphPatch } from "./graph/clones.js";
import type { GraphFile, Item, List } from "./graph/types.js";
import type { Hit, Source } from "./literature/types.js";
import type { CatalogModel } from "./models/openrouter.js";
import type { SpendStatus } from "./models/spend.js";
import type { Conversion, RosterSummary } from "./remote/wire.js";
import type { Widget } from "./widgets/model.js";

export type { CatalogModel, GraphFile, GraphPatch, Hit, Item, List, Source, SpendStatus, Widget };

/** One graph clone in the project: its name and how many rows sit in the graph and in the backlog. */
/**
 * One graph clone: its rows, and the one line saying what it means (`about` in graph.toml, empty when unset).
 * `newest` is the date the latest row entered (YYYY-MM-DD), and `timeline` counts the rows added in each of
 * `GRAPH_TIMELINE_BINS` equal spans from the oldest to the newest row, for the gallery's small picture.
 */
export type GraphSummary = {
  name: string;
  items: number;
  backlog: number;
  about: string;
  newest?: string;
  timeline: number[];
  /** On the account only, not cloned here yet. Opening it clones it. */
  remote?: boolean;
};
export const GRAPH_TIMELINE_BINS = 16;

/** A graph an agent was given, and the groups (first tags) its rows fall in. */
export type AssignedGraph = { name: string; groups: string[] };

/** A graph row's conversion to an artefact: its state, and the artefact as a project path once it came down. */
/** A project PDF's conversion to an artefact. `artefact` is the saved file's project path, once it is done. */
export type PdfConversion = { state?: Conversion["state"]; error?: string; artefact?: string };

/**
 * A graph is named by its ref: a project graph is its folder name, a personal one (the user's own, shared by
 * every project, kept in the app config dir) is `personal:<name>`.
 */
export const PERSONAL_GRAPH = "personal:";
export const isPersonalGraph = (ref: string) => ref.startsWith(PERSONAL_GRAPH);
export const graphLabel = (ref: string) => (isPersonalGraph(ref) ? ref.slice(PERSONAL_GRAPH.length) : ref);

/** UI ⇄ core wire protocol: JSON-RPC 2.0 over a local WebSocket (the same framing ACP and MCP use). */

/**
 * Version of the messages between the app and a core. Bump it when a change would break an older app or
 * worker; a remote core on another version is reported, with `lilac update` as the fix.
 */
export const PROTOCOL_VERSION = 2;

export const CORE_PORT = 4280;
export const CORE_URL = `ws://127.0.0.1:${CORE_PORT}`;
/** The address of a core on `port`. Always loopback: other machines come through a tunnel. */
export const coreUrlFor = (port: number) => `ws://127.0.0.1:${port}`;

/** A port or a `ws://localhost|127.0.0.1[:port]` address, else `undefined`. */
export function parseCoreAddress(raw: string): string | undefined {
  if (/^\d{1,5}$/.test(raw)) {
    const port = Number(raw);
    return port >= 1 && port <= 65535 ? coreUrlFor(port) : undefined;
  }
  return /^ws:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?\/?$/.test(raw) ? raw.replace(/\/$/, "") : undefined;
}

/** One ignored file or folder, by project-relative path. `symlink` is set when the path itself is a link. */
export type IgnoredEntry = { path: string; dir: boolean; symlink?: boolean };

/**
 * What the file tree lists. `files` are real files, plus a trailing slash for a directory git would not
 * open (a nested repo). A symlink to a directory is only in `symlinks`, so the tree can show it as a
 * folder. A symlink to a file, a broken link, and a link cycle are in both: they stay files.
 */
export type FileList = { files: string[]; symlinks: string[] };

/** `note`: people and agents edit it. `view`: a one-off agent visual, read-only for people. */
export type ArtefactType = "note" | "view";

/** One artefact as the list shows it. The fields come from the file's own metadata block. */
export type ArtefactEntry = {
  path: string;
  type: ArtefactType;
  title: string;
  createdBy?: string;
  createdAt?: string;
  // Last write, in ms since the epoch.
  modifiedAt: number;
  // In `artefacts/`. A fresh view in `.lilac/views/` is not kept until the user keeps it.
  kept: boolean;
};

/** Where an MCP server is stored. Project wins when both scopes use the same name. */
export type McpScope = "user" | "project";

/** How the agent reaches the server. Stdio is a local command. HTTP and SSE are remote. */
export type McpTransport = "stdio" | "http" | "sse";

/** Which harness terminal runs the sign-in command. */
export type McpSignIn = "claude" | "codex" | "opencode";

/** One server as Settings shows it. `env` and `headers` are templates, never secret values. */
export type McpServerInfo = {
  name: string;
  scope: McpScope;
  enabled: boolean;
  transport: McpTransport;
  command?: string;
  args: string[];
  url?: string;
  env: Record<string, string>;
  headers: Record<string, string>;
  /** Empty means every agent. */
  agents: string[];
  secrets: Array<{ name: string; source: string | null }>;
  /** A project server with this name is the one sessions use. */
  overridden: boolean;
  /** Set when a remote transport is not advertised by some selected agents. */
  note?: string;
};

/** A save from Settings. Token text does not belong here. Use `keys/set` for that. */
export type McpDraft = {
  name: string;
  scope: McpScope;
  enabled: boolean;
  transport: McpTransport;
  command?: string;
  args?: string[];
  url?: string;
  env?: Record<string, string>;
  headers?: Record<string, string>;
  agents?: string[];
};

/** Requests the UI sends to the core. */
export type Methods = {
  // `demo`: the core is running the canned agent-window demo (LILAC_DEMO=1). `protocol`: see PROTOCOL_VERSION.
  // `unsandboxed`: why the sandbox could not start on this machine; agents run without it.
  health: {
    params: undefined;
    result: { pid: number; project: string; demo?: boolean; protocol: number; unsandboxed?: string };
  };
  "notes/list": { params: undefined; result: string[] };
  // Every file in the project, plus which of those paths are symlinks. Dot-folders such as `.git` stay out.
  "files/list": { params: undefined; result: FileList };
  // What `files/list` leaves out because git ignores it (outputs, data). Without `dir`: the ignored files
  // and ignored folders of the whole project, folders not opened. With `dir`: that folder's direct children,
  // so a big ignored tree is read one level at a time. `.git`, `node_modules`, and similar stay out.
  "files/ignored": { params: { dir?: string }; result: IgnoredEntry[] };
  "notes/read": { params: { path: string }; result: string };
  // Any project file, read-only, for the viewers. Base64 bytes, or just `size` when over `maxBytes`.
  "files/read": {
    params: { path: string; maxBytes?: number };
    result: { size: number; base64?: string };
  };
  // Recent commits of the project's git, newest first, for the Changes view.
  "changes/log": { params: undefined; result: Array<{ hash: string; subject: string; date: string }> };
  // Unified diff of the working tree against HEAD, or of one commit. `path` narrows it to a file.
  "changes/read": { params: { commit?: string; path?: string }; result: { diff: string } };
  // `base` is the markdown the editor loaded. If the file changed since, the disk copy is returned.
  "notes/write": {
    params: { path: string; markdown: string; base: string };
    result: { markdown: string };
  };
  // The project summary (`.lilac/summary.md`): a few lines atop the Project window. A person or an agent
  // replaces it whole; a text over the limit is refused. Every write is pushed as `summary/changed`.
  "summary/read": { params: undefined; result: { text: string } };
  "summary/write": { params: { text: string }; result: { text: string } };
  // Artefacts in `artefacts/` and fresh views in `.lilac/views/`, newest first.
  "artefacts/list": { params: undefined; result: ArtefactEntry[] };
  // One artefact's HTML, or any other `.html` file in the project.
  "artefacts/read": { params: { path: string }; result: { html: string; entry: ArtefactEntry } };
  // Save a person's edit to an artefact (an annotation). If the file changed since `base`, the disk copy is
  // returned and nothing is written.
  "artefacts/write": { params: { path: string; html: string; base: string }; result: { html: string } };
  // Convert a project PDF to an artefact on the platform, saved next to the PDF (see artefacts/convert.ts).
  "pdfs/convert": { params: { path: string }; result: PdfConversion };
  // Where that conversion stands; quiet (no state) when signed out or never converted.
  "pdfs/conversion": { params: { path: string }; result: PdfConversion };
  // Where the same graph opens on the site (dashboard), from the server in use.
  "graphs/site": { params: { name: string }; result: { url: string } };
  // The project's graph clones (`.lilac/graphs/`), and one graph built from its rows: nodes, edges, frontier.
  "graphs/list": { params: undefined; result: GraphSummary[] };
  "graphs/read": { params: { name: string }; result: GraphFile };
  // An agent's own graphs: every call names the caller, and a graph outside its reach is refused.
  "graphs/assigned": { params: { agent: string }; result: AssignedGraph[] };
  "graphs/query": {
    params: { agent: string; question: string; graph?: string; tag?: string; budget?: number };
    result: { text: string };
  };
  "graphs/row": { params: { agent: string; graph?: string; id: string }; result: { text: string } };
  "graphs/map": {
    params: { agent: string; graph?: string; tag?: string; budget?: number };
    result: { text: string };
  };
  // An agent posts a graph view in the chat. `rows` are the ones it points at; the result is a note for the agent.
  "graphs/show": {
    params: { agent: string; graph?: string; rows?: string[]; note?: string };
    result: { text: string };
  };
  // Widgets. The app reads one and sends a person's edit as ops; the result is the widget as it now is.
  "widgets/read": { params: { id: string }; result: Widget };
  "widgets/apply": { params: { id: string; ops: unknown }; result: Widget };
  // A person's Save as artefact (or Update): copies the widget into `artefacts/` and returns it with `saved` set.
  "widgets/save": { params: { id: string }; result: Widget };
  // An agent's widget tools. Each names the caller and answers with text for the agent.
  "widgets/list": { params: { agent: string; id?: string }; result: { text: string } };
  "widgets/create": {
    params: {
      agent: string;
      kind: string;
      title: string;
      id?: string;
      data?: unknown;
      note?: string;
    };
    result: { text: string };
  };
  "widgets/update": { params: { agent: string; id: string; ops: unknown }; result: { text: string } };
  "widgets/show": {
    params: { agent: string; id: string; note?: string };
    result: { text: string };
  };
  // An agent's writes. Entities, interfaces and related rows are added, a tag is only suggested, and the user's note, tags and marks are never touched.
  "graphs/add": {
    params: {
      agent: string;
      graph?: string;
      url: string;
      entities?: string[];
      interfaces?: string[];
      related?: string[];
      backlog?: boolean;
    };
    result: { text: string };
  };
  "graphs/annotate": {
    params: {
      agent: string;
      graph?: string;
      id: string;
      entities?: string[];
      interfaces?: string[];
      related?: string[];
      abstract?: string;
      overview?: string;
      digest?: string;
      suggestTag?: string;
      reason?: string;
    };
    result: { text: string };
  };
  // Set the one line saying what a graph means. Empty clears it.
  "graphs/about": { params: { name: string; about: string }; result: GraphSummary };
  // Make an empty graph: the project's own, or a personal one (the user's, shared by every project).
  "graphs/create": { params: { name: string; personal?: boolean }; result: GraphSummary };
  // Edit one row (read mark, citations, relations). Answers with the rebuilt graph.
  "graphs/update": { params: { name: string; id: string; patch: GraphPatch }; result: GraphFile };
  // Move a row between lists. Archive takes it out of the graph and keeps the file.
  "graphs/move": { params: { name: string; id: string; to: List }; result: GraphFile };
  // Delete a row's artefact file (the row stays). A synced clone sends the deletion to the database itself.
  "graphs/detach": { params: { name: string; id: string }; result: GraphFile };
  // The row's source PDF as a project file, downloaded when the database has a newer copy than the cache.
  "graphs/pdf": { params: { name: string; id: string }; result: { path: string } };
  // Pull then push with the signed-in account. Answers with the lines the command prints.
  "graphs/sync": { params: { name: string }; result: { output: string } };
  // Add a project PDF to a synced graph as a paper row, with its PDF and its artefact if it has one. With
  // several synced graphs and no `graph`, it answers the names to choose from.
  "graphs/addPdf": {
    params: { path: string; graph?: string };
    result: { name: string; id: string } | { choose: string[] };
  };
  // Drop files on a synced graph: each becomes a row known by its name, then the clone pulls. Bytes are base64.
  "graphs/addFiles": {
    params: { name: string; files: { name: string; base64: string }[] };
    result: { added: number; changed: number; unchanged: number; failed: { name: string; error: string }[] };
  };
  // The file a row is, as a project file, downloaded from the database.
  "graphs/original": { params: { name: string; id: string }; result: { path: string } };
  // The text to paste to an outside agent so it can reach this graph, and where to make its token.
  "graphs/handoff": { params: { name: string }; result: { text: string; site: string } };
  // Make a token that reaches only this graph and answer with the block to paste, holding it. Shown once.
  "graphs/makeToken": { params: { name: string }; result: { text: string } };
  "agents/list": { params: undefined; result: string[] };
  // The project channel roster: name, cosmetic role, harness, color, and who coordinates.
  "agents/roster": { params: undefined; result: RosterMember[] };
  // Harness, grouped models, and whether each one can run (installed, logged in, key set).
  "agents/catalog": { params: undefined; result: HarnessCatalog[] };
  // Rewrite one roster member in `lilac.toml` and relaunch its session when the launch changes.
  // A rename keeps `@` mentions, the worktree, and the branch on the new name.
  "agents/edit": { params: { name: string; next: AgentDraft }; result: RosterMember[] };
  // Append one member. The worktree and branch appear on the first turn, not here.
  "agents/create": { params: { next: AgentDraft }; result: RosterMember[] };
  // The project's team history: where the team came from, and the last 10 teams.
  "roster/state": { params: undefined; result: RosterState };
  // The account's rosters, one card each. Needs sign-in.
  "roster/list": { params: undefined; result: RosterSummary[] };
  // Save the team to the account: the next version of `name` (`baseVersion` is the version it was read at),
  // or a new roster (`baseVersion` 0). Another save in between is `stale`: the version now on the account.
  // Nothing is merged. Answers with the new state.
  "roster/save": {
    params: { name: string; baseVersion: number; note?: string };
    result: { state: RosterState; stale?: number };
  };
  // Replace the team with an account roster (newest, or `version`). The old team goes to history.
  // Picks a roster, pulls an update, and resets to the version the project started from.
  "roster/pull": { params: { name: string; version?: number }; result: RosterState };
  // Put an earlier team back. Refused while an agent is in a turn, or an open thread needs an agent the team lacks.
  // The restore is recorded too. Answers with the new state.
  "roster/restore": { params: { at: number }; result: RosterState };
  // Drop a worker from the roster. The coordinator stays. The checkout is left on disk.
  "agents/remove": { params: { name: string }; result: RosterMember[] };
  // `propose_agent` from the coordinator's MCP server. The proposal waits for a person.
  "agents/propose": {
    params: {
      by: string;
      draft: AgentDraft;
      skills?: string[];
      graphs?: string[];
      reason: string;
      thread?: string;
    };
    result: { id: string; note: string };
  };
  // Every agent proposal so far, waiting or answered, oldest first.
  "agents/proposals": { params: undefined; result: AgentProposal[] };
  // A person says yes. `draft` is their edit of the proposal. Creates the agent, with its skills and graphs.
  "agents/proposals/accept": { params: { id: string; draft?: AgentDraft }; result: RosterMember[] };
  // A person says no. The same name cannot be proposed again.
  "agents/proposals/dismiss": { params: { id: string }; result: null };
  // Post a user message on the project channel. Line-start `@name` mentions route it.
  // `attachments` are files or long pastes. The core stages them, then the addressed agents see them.
  // `thread` posts inside that open thread: to its `@` participants, or to every participant.
  "channel/send": {
    params: { text: string; attachments?: InboundAttachment[]; thread?: string };
    result: { id: string; files: ChannelAttachment[] };
  };
  // Channel transcript, oldest first. Agent context is a subset; this is the whole chat.
  "channel/history": { params: undefined; result: ChannelMessage[] };
  // Resolves once every routed turn for the current burst has finished.
  "channel/settled": { params: undefined; result: null };
  // Share this project's chat with its other machines through the signed-in account. `signedIn` says whether
  // sync can be turned on. `on` makes the platform project and starts syncing, `off` stops (the platform keeps
  // its copy), `delete` removes the platform's copy and stops.
  "sync/status": { params: undefined; result: SyncStatus & { signedIn: boolean } };
  "sync/on": { params: undefined; result: SyncStatus };
  "sync/off": { params: undefined; result: SyncStatus };
  "sync/delete": { params: undefined; result: SyncStatus };
  // Where each agent runs. Absent when the chat is not synced. `place` sends an agent to a machine, or home on null.
  "sync/placement": { params: undefined; result: SyncPlacement | null };
  // Add an environment (a machine running `lilac worker`) to this synced project: it clones the git remote and
  // joins the chat. Needs sync on and a git remote. The result is the environment's name.
  "sync/join": { params: { environment: string }; result: { name: string } };
  "sync/place": { params: { agent: string; machine: string | null }; result: SyncPlacement | null };
  // `ask_agent` from a member's MCP server. Posts the same line an `@` would, runs `to`, returns its reply.
  // `wait: false` returns at once; the reply is then the caller's next message.
  "channel/ask": {
    params: { from: string; to: string[]; text: string; doneWhen?: string; wait?: boolean };
    result: { answer: string };
  };
  // `open_thread`: the coordinator opens a thread and sends `text` to each participant in it.
  "channel/thread/open": {
    params: {
      from: string;
      topic: string;
      participants: string[];
      text: string;
      doneWhen?: string;
      id?: string;
      // Names only. The core adds the round cap, so a model cannot choose to loop forever.
      workflow?: ThreadWorkflowRequest;
      // The Task the thread works on. A sweep needs one with an accepted brief, and puts the participants on it.
      task?: string;
    };
    result: { id: string };
  };
  // `close_thread`: the opener closes one. No `id` means the thread of its current turn, else its latest.
  "channel/thread/close": { params: { from: string; summary: string; id?: string }; result: { id: string } };
  // `read_thread`: the stub and every line of one thread, for members who only see the stub.
  "channel/thread/read": { params: { id: string; tail?: number }; result: { text: string } };
  // `critic_verdict`: the loop's critic ends its review with approve (the loop ends) or revise (back to the generator).
  "channel/thread/verdict": {
    params: { from: string; decision: Verdict; feedback?: string };
    result: { note: string };
  };
  // The user's Continue on a thread paused at its Task's limit: grants the same amount again and resumes the work.
  "channel/thread/continue": { params: { id: string }; result: { id: string } };
  // What each Task and the project have used, with each Task's limit as it stands.
  "cost/read": { params: undefined; result: CostState };
  // The user's Stop: cancels the running turns of one thread and closes it as "Stopped by you".
  "channel/thread/stop": { params: { id: string }; result: { id: string } };
  // `invite_to_thread` and the thread header's add-agent control. `from` is "user" or the coordinator.
  // Members join an open thread. With `text` (from the coordinator), each invitee is sent it inside the thread.
  "channel/thread/invite": {
    params: { from: string; id: string; names: string[]; text?: string };
    result: { added: string[] };
  };
  // `rename_thread` and the thread header's edit dialog. `from` is "user" or the coordinator.
  // Rename the thread (`topic`), and/or take members out of it (`remove`). The opener cannot be removed.
  "channel/thread/edit": {
    params: { from: string; id: string; topic?: string; remove?: string[] };
    result: { id: string };
  };
  // `list_threads`: one stub per thread, newest first, so a member can find a thread it was never told about.
  "channel/thread/list": { params: { status?: "open" | "closed" }; result: { text: string } };
  // Every task, complete ones included, oldest first. The UI splits open from the archive.
  "tasks/list": { params: undefined; result: TasksState };
  // A person writes a task. Agents have no way to create one. Without `code` the codeword is made from the sentence.
  "tasks/create": {
    params: {
      kind: TrackedTaskKind;
      text: string;
      code?: string;
      parent?: string;
      metric?: string;
      // The accepted brief the task starts with (five `## ` parts, see `core/src/tasks/brief.ts`).
      brief?: string;
      graphs?: string[];
    };
    result: TrackedTask;
  };
  // Edit the sentence, the metric, the codeword (`rename`) or the graphs handed to the task. An empty metric removes
  // it, and `graphs` replaces the whole list (empty removes it). `limit` is a person's safety limit for the task, and
  // `null` goes back to the defaults. No agent tool sets it.
  "tasks/update": {
    params: {
      code: string;
      rename?: string;
      text?: string;
      metric?: string;
      graphs?: string[];
      limit?: TaskLimit | null;
    };
    result: TrackedTask;
  };
  // Without `cascade` this refuses while tasks below are open, and names them.
  "tasks/complete": { params: { code: string; outcome?: string; cascade?: boolean }; result: TrackedTask };
  "tasks/reopen": { params: { code: string }; result: TrackedTask };
  "tasks/remove": { params: { code: string }; result: null };
  // `report_progress` from a member's MCP server. `agent` links the caller to the task.
  "tasks/report": { params: { code: string; text: string; agent?: string }; result: TrackedTask };
  // The research report of an open question, in Markdown. Writing again replaces it. The writing agent joins the task.
  "tasks/writeReport": { params: { code: string; text: string; agent?: string }; result: TrackedTask };
  // `write_brief` from a member's MCP server, or a person's edit (no `agent`, which saves at once). An agent's first
  // brief, and its change to Goal, Done looks like or Out of scope, wait for a person (`briefProposal`).
  "tasks/writeBrief": {
    params: { code: string; text: string; why?: string; agent?: string };
    result: TrackedTask;
  };
  // A person accepts the waiting brief, or their own edit of it (`text`).
  "tasks/acceptBrief": { params: { code: string; text?: string }; result: TrackedTask };
  "tasks/dismissBrief": { params: { code: string }; result: TrackedTask };
  // `check_report`: every source, quote, link and number of a question's report, with its state (`core/src/tasks/check.ts`).
  // The sources are looked up in the graphs the caller may use. A call with no `agent` is a person's and sees them all.
  "tasks/checkReport": { params: { code: string; agent?: string }; result: EvidenceLine[] };
  // A verdict on the current report, from the checker or the critic. Rewriting the report drops both.
  "tasks/writeReview": {
    params: {
      code: string;
      role: "check" | "critic";
      by: string;
      model?: string;
      verdict: ReviewVerdict;
      text: string;
    };
    result: TrackedTask;
  };
  // `propose_task` and `propose_done` from a member's MCP server. The proposal waits for a person.
  "tasks/propose": {
    params:
      | {
          type: "new";
          kind: TrackedTaskKind;
          // The codeword. `propose_task` always sends one. Without it, one is made from the sentence.
          code?: string;
          text: string;
          parent?: string;
          metric?: string;
          // The brief the task starts with when a person accepts.
          brief?: string;
          // Graphs the task would work in. They must exist, and a person's Accept hands them over.
          graphs?: string[];
          by: string;
        }
      | { type: "done"; code: string; outcome: string; by: string };
    result: { id: string; note: string };
  };
  // A person says yes: a `new` proposal becomes a task, a `done` one completes it (`cascade` as in complete).
  "tasks/accept": { params: { id: string; outcome?: string; cascade?: boolean }; result: TrackedTask };
  // A person says no. A dismissed `new` text cannot be proposed again.
  "tasks/dismiss": { params: { id: string }; result: null };
  // A person puts a channel member on an open task, or takes any name off.
  "tasks/assign": { params: { code: string; agent: string }; result: TrackedTask };
  "tasks/unassign": { params: { code: string; agent: string }; result: TrackedTask };
  // `list_tasks`: the open tree, one task in full, or the archive, as plain text for an agent.
  "tasks/read": {
    params: { code?: string; archive?: boolean; agent?: string };
    result: { text: string };
  };
  // Who may @ whom. `central` is the star (Lead is the hub). `full` is a mesh. `custom` is `links`.
  "channel/topology": { params: undefined; result: ChannelTopology };
  // Rewrite `[channel]` in lilac.toml. The next turn of each agent sees the new allow list.
  "channel/topology/set": { params: ChannelTopology; result: ChannelTopology };
  // Add a ready-made agent to `lilac.toml` (the empty chat's one-click buttons). Names a provider, never a
  // key. Returns the agents now available.
  "agents/add": { params: { agent: "opencode" | "claude" | "codex" }; result: string[] };
  // Every agent run so far as a forest: each agent turn is a root, subagents and delegations hang under it.
  "agents/tree": { params: undefined; result: AgentNode[] };
  // Who is working right now. Empty when everyone is idle. Same fold the channel line uses.
  "agents/now": { params: undefined; result: AgentActivity[] };
  // Ask the agent's session to cancel the open turn (`session/cancel`). Idle names are a no-op.
  // `reason: "timeout"` is a caller that gave up waiting (`lilac run --timeout`); the saved transcript says so.
  "agents/interrupt": { params: { agent: string; reason?: "timeout" }; result: null };
  // What the agent's session was given, by category, with estimated tokens, plus its skills and last dream.
  "agents/analysis": { params: { name: string }; result: AgentAnalysis };
  // Dream: the agent distils its own memory, then its session restarts without the old conversation.
  // Backed up first; a busy agent answers `skipped`.
  "agents/dream": { params: { name: string }; result: DreamResult };
  // The memory tools' calls. `agent` is the caller (the tool server's `LILAC_AGENT`), so every call stays in
  // that agent's own folder. A save over the file's limit is refused with the file's text.
  "memory/remember": { params: MemoryCall & { text: string }; result: MemorySaved };
  "memory/recall": { params: MemoryCall; result: { text: string } };
  "memory/rewrite": { params: MemoryCall & { text: string }; result: MemorySaved };
  // The Context tab's view of those files: list them, read one with its older versions, save a person's edit,
  // or put an older version back. Every replaced version is kept, so none of this loses text.
  "memory/files": { params: { agent: string }; result: MemoryFile[] };
  "memory/read": { params: MemoryTarget; result: { text: string; versions: MemoryVersion[] } };
  "memory/write": { params: MemoryTarget & { text: string }; result: MemorySaved };
  "memory/restore": { params: MemoryTarget & { version: string }; result: { text: string } };
  // Standing instructions for one agent: trait ids, skill refs, the custom text, and the STE switch.
  // A skill ref is `project/<name>` or `app/<name>`. None means shared rules only.
  // `composed` is what the harness is given. `ste` absent means unset (the role default).
  "profiles/read": {
    params: { agent: string };
    result: {
      traits: string[];
      skills: string[];
      graphs?: string[];
      body: string;
      composed: string;
      ste?: boolean;
    };
  };
  // Rejects an unknown trait, a conflict, or a bad skill ref. An empty profile deletes the file, unless `ste` is set.
  "profiles/write": {
    params: {
      agent: string;
      traits: string[];
      skills: string[];
      graphs?: string[];
      body: string;
      ste?: boolean;
    };
    result: {
      traits: string[];
      skills: string[];
      graphs?: string[];
      body: string;
      composed: string;
      ste?: boolean;
    };
  };
  "command/send": { params: { text: string }; result: null };
  // Answer a permission prompt raised while a turn is in progress.
  // `always` remembers this prompt for the project, so the next matching request does not ask.
  "permission/respond": { params: { id: string; allow: boolean; always?: boolean }; result: null };
  // Chat status bar. `mode` is ask, plan, or agent. `level` is default or full.
  // Dev defaults the mode to agent. The level defaults to default, which still asks.
  // `agent` is the roster member. Absent reads the project default mode. Level is always the project's.
  // `bypass` is false when that member's live session did not accept the harness bypass. Absent otherwise.
  "permissions/read": {
    params: { agent?: string } | undefined;
    result: { mode: PermissionMode; level: PermissionLevel; agent?: string; bypass?: boolean };
  };
  // With `agent`, `persist` writes that member's mode in `.lilac/permissions.json`.
  // Without it, `persist` writes `[permissions] mode` in lilac.toml. `level` writes `[permissions] level`.
  // False keeps the change in this process. Pass `mode`, `level`, or both.
  "permissions/set": {
    params: { mode?: PermissionMode; level?: PermissionLevel; persist?: boolean; agent?: string };
    result: { mode: PermissionMode; level: PermissionLevel; agent?: string };
  };
  // Extra places agents may read. The open project is always included and is not in `dirs`.
  // A read there is allowed with no card. A write still follows the permission level.
  // The next session picks this up. Claude, Codex, and OpenCode read the folders at launch.
  "access/read": { params: undefined; result: AccessInfo };
  // `dirs` replaces the list. A path inside the project is rejected. Omit a field to leave it.
  "access/set": {
    params: { scope?: AccessScope; dirs?: string[] };
    result: AccessInfo;
  };
  "trace/list": { params: undefined; result: TraceEvent[] };
  "questions/list": { params: undefined; result: Question[] };
  "questions/get": { params: { id: string }; result: QuestionDetail };
  "questions/history": { params: { id: string }; result: QuestionCommit[] };
  // The agent writes through these. The core commits; the caller does not touch the files.
  "questions/addTask": { params: { questionId: string; summary: string }; result: Task };
  "questions/addFinding": { params: { taskId: string; summary: string }; result: Finding };
  // Notes an agent changed and the user has not reviewed: path → the note's text before the edits.
  "review/list": { params: undefined; result: Record<string, string> };
  // The editor resolved blocks. `before` is what is still unreviewed, or null when the note is clean.
  "review/set": { params: { path: string; before: string | null }; result: null };
  // The research graph: every question with its tasks and findings, read from the git research tree.
  "graph/read": { params: undefined; result: ResearchGraph };
  // The generated project map, the same Markdown the agent is given.
  "map/read": { params: undefined; result: { markdown: string } };
  // Papers with a citation key in the project's graphs (the library and the rest). A note may cite only these
  // keys. With `agent`, only the graphs that member may use (its profile's, and the library).
  "sources/list": { params: { agent?: string } | undefined; result: Source[] };
  // Throws if a note cites a key no paper has. Returns the MyST citation to paste.
  "sources/cite": { params: { ids: string[]; agent?: string }; result: { markdown: string } };
  // Search arXiv, OpenAlex, and Zotero. A backend that is down is listed in `skipped`.
  "literature/search": {
    params: { query: string; backend?: string };
    result: { results: Hit[]; skipped: Record<string, string> };
  };
  // Fetch one hit by ref and add it to `graph` (the shared library by default). The agent never supplies metadata
  // itself, and a graph its profile does not give it is refused.
  "literature/add": {
    params: { ref: string; graph?: string; agent?: string };
    result: { source: Source; added: boolean };
  };
  // Add the entries of a project `.bib` file (path), or BibTeX text, to `graph` (the library by default).
  "literature/importBibtex": {
    params: { path?: string; text?: string; graph?: string; agent?: string };
    result: Array<{ source: Source; added: boolean }>;
  };
  // The project's linked sources (`[context] links` in lilac.toml): websites, papers, repos outside the folder.
  // Adding saves the link and starts fetching it; progress arrives as `context/links/updated`. A host outside
  // the network allowlist asks for approval in the agent pane first.
  "context/links/list": { params: undefined; result: LinkInfo[] };
  "context/links/add": { params: { url: string }; result: LinkInfo[] };
  "context/links/remove": { params: { url: string }; result: LinkInfo[] };
  // Fetch again, for one link or all of them. A web page is re-cached in place; a paper is already final.
  "context/links/refresh": { params: { url?: string }; result: LinkInfo[] };
  // Background runs: processes the core starts and the window can close on. Newest first.
  "runs/list": { params: undefined; result: Run[] };
  "runs/start": { params: { command: string; name?: string; cwd?: string }; result: Run };
  // Kills the run's process group and returns once it is gone.
  "runs/stop": { params: { id: string }; result: Run };
  // Project skills and the app library. A broken one carries its `error`.
  "skills/list": { params: undefined; result: Skill[] };
  // The `SKILL.md` text, and `text`, the block a profile includes when this skill is assigned.
  "skills/read": {
    params: { name: string; scope: SkillScope };
    result: {
      name: string;
      scope: SkillScope;
      description: string;
      markdown: string;
      text: string;
      error?: string;
    };
  };
  // Write `<name>/SKILL.md` into the project library or the app library.
  "skills/create": {
    params: { name: string; description: string; body: string; scope: SkillScope };
    result: Skill[];
  };
  // Copy a `SKILL.md`, one skill folder, or a folder of skill folders into `scope`.
  "skills/import": { params: { path: string; scope: SkillScope }; result: Skill[] };
  // Save a copy in the other library. The original stays.
  "skills/copy": { params: { name: string; from: SkillScope; to: SkillScope }; result: Skill[] };
  // Delete that skill folder. A skill that ships with lilac is not copied back.
  "skills/remove": { params: { name: string; scope: SkillScope }; result: Skill[] };
  // Skills an agent suggested, waiting for a person. Nothing is assigned until `skills/accept`, which moves
  // the skill into the project library and adds it to that agent's profile.
  "skills/propose": {
    params: { agent: string; name: string; description: string; text: string };
    result: SkillProposal;
  };
  "skills/proposals": { params: { agent: string }; result: SkillProposal[] };
  "skills/accept": { params: { agent: string; name: string }; result: SkillProposal[] };
  "skills/dismiss": { params: { agent: string; name: string }; result: SkillProposal[] };
  // The read-only view of `lilac.toml` for the settings window: agent commands (never their env, which may
  // hold keys) and the effective network policy.
  "settings/read": {
    params: undefined;
    result: {
      agents: Array<{ name: string; command: string }>;
      network: { mode: string; allow: string[] };
    };
  };
  // Settings > Save agent transcripts: one file per channel turn under `folder`. Absent toggle: on in dev builds.
  "transcripts/read": { params: undefined; result: { on: boolean; folder: string } };
  "transcripts/set": { params: { on: boolean }; result: { on: boolean; folder: string } };
  // A few recommended open models on OpenRouter, with context length and price, from its public API.
  "models/list": { params: undefined; result: CatalogModel[] };
  // Which providers have a key, and where it comes from. The key itself never crosses this wire.
  "keys/status": { params: undefined; result: KeyStatus[] };
  // Official CLI subscription logins for Claude Code and Codex. Never a token, email, or key.
  "logins/status": { params: undefined; result: LoginStatus[] };
  // Open the Terminal tab's shell and run `claude auth login` or `codex login`. The CLI's output
  // stays on that pty. This returns the terminal id, never a token.
  "logins/start": { params: { harness: "claude" | "codex" }; result: { id: string } };
  // Agent login (`request_login`). Starts the official CLI and returns the page to open, plus a
  // one-time code when the CLI printed one. Never a token. `signed-in` means the CLI was already done.
  "logins/begin": {
    params: { service: "gh" | "claude" | "codex" };
    result: { state: "prompt"; id: string; url: string; code?: string } | { state: "signed-in" };
  };
  // Wait until that CLI exits, then check status. `ok` is the only field. No CLI output.
  "logins/wait": { params: { id: string }; result: { ok: boolean } };
  // Stop a login the person declined. The CLI is killed. Nothing about the credential is returned.
  "logins/cancel": { params: { id: string }; result: null };
  // Run the official install command for Claude Code, Codex, or OpenCode in the Terminal tab, so the
  // person watches it. Returns the terminal id.
  "tools/install": { params: { tool: "claude" | "codex" | "opencode" }; result: { id: string } };
  // Save a provider's key, or an MCP token, in the app config dir (never the project). `null` removes it.
  // An MCP token's name is the env var itself (`GITHUB_MCP_TOKEN`). The value never comes back.
  "keys/set": { params: { provider: string; key: string | null }; result: null };
  // MCP servers from the user config and this project's `[tools]`. Secrets are names and sources only.
  "mcp/list": {
    params: undefined;
    result: { servers: McpServerInfo[]; agents: string[]; presets: McpPreset[] };
  };
  "mcp/save": { params: McpDraft; result: { servers: McpServerInfo[] } };
  "mcp/remove": { params: { name: string; scope: McpScope }; result: { servers: McpServerInfo[] } };
  // Spawn or call the server and ask for its tools. The reply is names and a short status, never a token.
  "mcp/test": {
    params: { name: string; scope: McpScope };
    result: { ok: boolean; tools: string[]; message: string };
  };
  // Type the harness sign-in into the project terminal. Returns the terminal id and a hint, never a token.
  "mcp/signin": {
    params: { name: string; scope: McpScope; harness: McpSignIn };
    result: { id?: string; hint: string };
  };
  // Spend through OpenRouter and the `[budget] max_usd` cap. Empty without an OpenRouter key.
  "budget/read": { params: undefined; result: SpendStatus | null };
  // The agent's shell asks how to run a command inside the sandbox. Not for the UI.
  "sandbox/wrap": {
    params: { argv: string[] };
    result: { command: string; args: string[]; env: Record<string, string> };
  };
  // The run's combined stdout and stderr as a terminal would show it. The last lines unless `full`.
  "runs/log": { params: { id: string; full?: boolean }; result: { text: string; truncated: boolean } };
  // The Terminal tab: the user's own shell in the project root, outside the agent sandbox. Passing the `id`
  // of a live session re-attaches and returns what it printed (`replay`); anything else starts a new shell.
  "terminal/open": {
    params: { cols: number; rows: number; id?: string };
    result: { id: string; replay: string };
  };
  "terminal/write": { params: { id: string; data: string }; result: null };
  "terminal/resize": { params: { id: string; cols: number; rows: number }; result: null };
  // Hangs up the shell's process group and returns once it is gone.
  "terminal/close": { params: { id: string }; result: null };
};

/** Notifications the core pushes to the UI. */
export type Notifications = {
  "trace/event": TraceEvent;
  // The permission mode or access level changed (the status bar, Settings, or a headless flag).
  // `agent` is set when one member's mode changed. Absent means the project default.
  // `level` is always the project access level.
  "permissions/updated": { mode: PermissionMode; level: PermissionLevel; agent?: string };
  // Agent nodes that started, changed activity, or finished. Merge into the tree by `id`.
  "agents/activity": AgentNode[];
  // The working set. Replaces the previous list. Empty means everyone is idle.
  "agents/now": AgentActivity[];
  // A channel message, or a live queue / hop-cap notice.
  "channel/event": ChannelEvent;
  // Chat sync turned on or off, or its progress changed.
  "sync/updated": SyncStatus;
  // An agent was placed on another machine, or back home.
  "sync/placed": SyncPlacement | null;
  // A task was created or changed. Carries the whole state, like `runs/updated`.
  "tasks/updated": TasksState;
  // The project's team changed (an edit, a restore). Carries the whole state.
  "roster/changed": RosterState;
  // An agent proposal was made or answered. Carries the whole list.
  "agents/proposals/updated": AgentProposal[];
  // A note file changed outside the editor (an agent write, or another process).
  "notes/changed": { path: string; markdown: string };
  // The project summary was written (by a person or an agent).
  "summary/changed": { text: string };
  // An artefact file was written or removed. The UI re-reads it and the list.
  "artefacts/changed": { path: string };
  // A widget was made or changed. Carries the whole widget, and every card of it redraws.
  "widgets/changed": Widget;
  // A graph's rows or settings changed on disk (a terminal command, an agent, a sync). The UI re-reads it.
  "graphs/changed": { name: string };
  // An agent's profile file was written (graph assignment, traits…). Views showing it read it again.
  "profiles/changed": { agent: string };
  // An agent proposed a skill, or one of its proposals was accepted or dismissed.
  "skills/proposals": { agent: string };
  // An agent turn was committed on a question branch. `id` is that question.
  "questions/updated": { id: string };
  // A turn ended with these notes changed. Each value is the text before the turn's edits.
  "review/updated": { changed: Record<string, string> };
  // The project map was regenerated.
  "map/updated": { markdown: string };
  // The cached sources changed (a paper was added).
  "sources/updated": Source[];
  // A linked source started or finished fetching. Carries the whole list.
  "context/links/updated": LinkInfo[];
  // A run started, logged a new line, or ended. Carries the whole list.
  "runs/updated": Run[];
  // A terminal session printed something, or its shell ended.
  "terminal/output": { id: string; data: string };
  "terminal/exit": { id: string; code: number };
  // The official login command in the terminal exited. No token. The UI asks `logins/status` again.
  "logins/exited": { harness: "claude" | "codex" };
  // The install command in the terminal exited. The UI probes the tools again.
  "tools/installed": { tool: "claude" | "codex" | "opencode" };
};

/** What happened in an agent turn: the command sent, each ACP update streamed back, and how it ended. */
export type TraceEntry = {
  agent: string;
} & (
  | { kind: "prompt"; text: string }
  // What the harness says this turn runs on, which is the account default when the roster names no model.
  | { kind: "model"; model?: string; effort?: string }
  | { kind: "update"; update: SessionUpdate }
  // The agent is waiting for consent. `decision` is the pane's answer.
  | { kind: "permission"; id: string; title: string }
  | { kind: "decision"; id: string; allow: boolean }
  // A session started with these skills linked where the agent reads them.
  | { kind: "skills"; names: string[] }
  // One context provider's outcome for this agent: injected, dropped by the token budget, or failed.
  | ({ kind: "context"; provider: string; placement: Placement } & (
      | { status: "injected"; tokens: number; hash: string; text: string; meta?: Record<string, unknown> }
      | { status: "dropped"; tokens: number; hash: string; reason: string }
      | { status: "error"; reason: string }
    ))
  // One agent handed work to another. The callee's turn follows, under this agent's name.
  // The channel writes this when it routes an `@` mention. The agent tree hangs the callee under the caller.
  | { kind: "delegate"; to: string; task: string }
  // Spend through OpenRouter after a turn, against `[budget] max_usd` when the project sets one.
  | ({ kind: "budget" } & SpendStatus)
  | { kind: "stop"; stopReason: string }
  | { kind: "error"; message: string }
  // This turn's saved transcript (Settings > Save agent transcripts), as an absolute path.
  | { kind: "transcript"; file: string }
  // A remote MCP server was left out of session/new because the agent did not advertise that transport.
  | { kind: "mcp"; name: string; reason: string }
);

export type TraceEvent = TraceEntry & { seq: number; time: number };

/** How a roster member runs. The chat shows it as a faint subtitle under the name. */
export type Harness = "claude-code" | "codex" | "opencode";

/**
 * Reasoning effort, where the harness has one.
 * Claude Code reads `CLAUDE_CODE_EFFORT_LEVEL`. Codex reads `model_reasoning_effort`.
 * OpenCode passes it through on the OpenRouter request.
 */
export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type Effort = (typeof EFFORTS)[number];

/**
 * One member of the project channel. Exactly one has `coordinator: true`.
 * `name` is what `@` mentions resolve to. `"user"` and `"channel"` are reserved and are not members.
 * `harness`, `model`, and `effort` are how this member's ACP process is launched.
 */
export type RosterMember = {
  name: string;
  /** Cosmetic label, shown with the name. */
  role: string;
  harness: Harness;
  /**
   * Gateway the model is reached through (`anthropic`, `openai`, `openrouter`, or an OpenCode provider).
   * Absent means the harness default.
   */
  provider?: string;
  /** Model id for that harness. Absent means the harness default at launch. */
  model?: string;
  /** Reasoning effort. Absent means the harness default. */
  effort?: Effort;
  /** Color for this member's messages in the chat. */
  color: string;
  coordinator: boolean;
};

/** One agent of a saved team: its `[[agent]]` row and its profile file as text (`""` when it has none). */
export type RosterAgent = {
  member: RosterMember;
  profile: string;
};

/**
 * A whole team at one moment: what a roster stores, and what a project reads or applies.
 * `skills` maps a skill ref (`project/<name>`) to its SKILL.md, for assigned skills that do not ship with Lilac.
 */
export type RosterSnapshot = {
  agents: RosterAgent[];
  skills?: Record<string, string>;
};

/** What the UI sees of a project's team history: each entry's note and who was on that team. */
export type RosterState = {
  /** The account roster this team was copied from, when it was. */
  from?: { name: string; version: number };
  /** True when the team now differs from that copy. This project's fork. */
  edited: boolean;
  /** The account roster's newest version, when it could be learned (signed in). Newer than `from` means an update. */
  latest?: number;
  /** Newest last. Restoring names an entry by its `at`. */
  history: { at: number; note: string; agents: Pick<RosterMember, "name" | "color" | "coordinator">[] }[];
};

/** One model in a harness picker, grouped by the provider that serves it. */
export type ModelChoice = {
  id: string;
  name: string /** This model accepts a reasoning effort. */;
  effort: boolean;
};

export type ModelGroup = { provider: string; label: string; models: ModelChoice[] };

/** What the edit modal can do about a harness that cannot run yet. */
export type HarnessFix = { kind: "login"; harness: "claude" | "codex" } | { kind: "key"; provider: string };

/** Whether one provider can run: a plan login, a saved key, or neither. */
export type ProviderReadiness = {
  provider: string;
  ok: boolean;
  warning?: string;
  fixes: HarnessFix[];
};

/** Models and readiness for one harness. The edit modal renders this. The composer does not. */
export type HarnessCatalog = {
  harness: Harness;
  label: string;
  installed: boolean;
  /** Set when the ACP command is missing. Saving still asks the user to confirm. */
  installWarning?: string;
  efforts: Effort[];
  groups: ModelGroup[];
  readiness: ProviderReadiness[];
};

/**
 * Soft guidance for the roster. Six or more is still a valid project.
 * The sidebar and the agent modal show this; neither one refuses a create.
 */
export const AGENT_SOFT_LIMIT = 6;
export const AGENT_SOFT_LIMIT_MESSAGE = "We recommend at most 6 agents per project";

/** The note to show once the roster reaches the soft limit, or nothing before that. */
export function agentLimitNote(count: number): string | undefined {
  return count >= AGENT_SOFT_LIMIT ? AGENT_SOFT_LIMIT_MESSAGE : undefined;
}

/** Swatches for roster members. A new agent takes the first color nobody else uses. */
export const AGENT_COLORS = [
  "#e6e6e6",
  "#8eb4d4",
  "#9cbe9a",
  "#d4a58a",
  "#c4b0d4",
  "#d4c48a",
  "#8ad4c4",
] as const;

/**
 * First palette color not already on the roster. Past the palette, each extra agent gets a fresh saturated hue
 * (the golden angle keeps neighbours far apart), so a large roster stays distinguishable.
 */
export function unusedAgentColor(used: readonly string[]): string {
  const taken = new Set(used.map((color) => color.trim().toLowerCase()));
  const free = AGENT_COLORS.find((color) => !taken.has(color));
  if (free) return free;
  for (let step = taken.size; ; step++) {
    const hue = (step * 137.508) % 360;
    // HSL(hue, 75%, 60%) to hex: strong color that reads on both dark and light surfaces.
    const channel = (n: number) => {
      const k = (n + hue / 30) % 12;
      const value = 0.6 - 0.3 * Math.max(-1, Math.min(k - 3, 9 - k, 1));
      return Math.round(value * 255)
        .toString(16)
        .padStart(2, "0");
    };
    const color = `#${channel(0)}${channel(8)}${channel(4)}`;
    if (!taken.has(color)) return color;
  }
}

/** The fields `agents/edit` and `agents/create` may set. Create never makes a coordinator. */
export type AgentDraft = {
  name: string;
  role?: string;
  harness: Harness;
  provider?: string;
  model?: string;
  effort?: Effort;
  color?: string;
};

/** A new agent the coordinator suggests. It exists only after a person accepts: the roster is untouched until then. */
export type AgentProposal = {
  id: string;
  by: string;
  at: number;
  status: "pending" | "created" | "dismissed";
  draft: AgentDraft;
  // Skill refs (`project/<name>`, `app/<name>`) and graph names written into the agent's profile on accept.
  skills: string[];
  graphs: string[];
  reason: string;
  // Id of the thread whose turn proposed it. Absent for a proposal made in the main channel.
  thread?: string;
};

/** A loop critic's decision on a draft. */
export type Verdict = "approve" | "revise";

/**
 * How replies move inside a thread. `loop`: the generator drafts, the critic reviews and gives a verdict,
 * and a revise goes back to the generator. `sweep`: the readers work side by side, the writer writes one
 * report, the checker and then the critic judge it, and a revise goes back to the writer.
 * `maxRounds` is the core's own bound, never a user setting.
 */
export type ThreadWorkflow =
  | { kind: "loop"; generator: string; critic: string; maxRounds: number }
  | { kind: "sweep"; readers: string[]; writer: string; checker: string; critic: string; maxRounds: number };

/** What the lead asks for in `open_thread`: names only, since the core adds the round bound. */
export type ThreadWorkflowRequest =
  | { kind?: "loop"; generator: string; critic: string }
  | { kind: "sweep"; readers: string[]; writer: string; checker: string; critic: string };

/**
 * What a channel message is for.
 * `say`: ordinary text. `task`: coordinator assigns work (`doneWhen` is the stop condition).
 * `report` / `question`: a worker writing to the coordinator.
 * `notice`: the channel itself, such as the hop cap ("waiting for you").
 * `thread`: the line that opens a thread (`text` is the topic) or closes it (`text` is the summary).
 * `status`: a coordinator reply to the user while agents are still working on that request.
 * The chat folds it with agent traffic, so it does not interrupt the user.
 */
export type ChannelKind = "say" | "task" | "report" | "question" | "notice" | "thread" | "status";

/**
 * A file or long paste staged onto one channel message.
 * `path` is project-relative. A modest paste keeps its body in `text` instead.
 */
export type ChannelAttachment = {
  name: string;
  bytes: number;
  mime: string;
  role: "image" | "pdf" | "file" | "paste";
  path?: string;
  text?: string;
  warning?: string;
};

/**
 * What a drop, a file picker, or `lilac run --attach` hands the core.
 * `path` is one file the user named. `bytes` is an upload with no path. `paste` is clipboard text.
 */
export type InboundAttachment =
  | { kind: "path"; path: string }
  | { kind: "bytes"; name: string; base64: string }
  | { kind: "paste"; text: string };

/**
 * One line on the project channel.
 * `from` is `"user"`, `"channel"`, or a roster name. `to` is `"user"` or a roster name.
 * `to` `"user"` is a line for the person at the keyboard. The chat shows that line to you.
 */
export type ChannelMessage = {
  id: string;
  from: string;
  to: string;
  kind: ChannelKind;
  text: string;
  /** Set when `kind` is `"task"`. */
  doneWhen?: string;
  time: number;
  /** Files and pastes for this line. Only the agents this message addresses receive them. */
  attachments?: ChannelAttachment[];
  /** Roster names on this same ask, including `to`, when one line named several. */
  audience?: string[];
  /** Readable id of the thread this line belongs to (`damping`). Only its participants see the line. */
  thread?: string;
  /** On a notice inside a thread: the members who joined it. The thread's participants grow by these. */
  invited?: string[];
  /** On a notice inside a thread: its new topic, from a rename. */
  renamed?: string;
  /** On a notice inside a thread: the members removed from it. The thread's participants shrink by these. */
  removed?: string[];
  /** Set only on the two `thread` lines. */
  threadStatus?: "open" | "closed";
  /** Only on the open line: how replies move inside the thread. Absent means free talk. */
  workflow?: ThreadWorkflow;
  /** Only on the open line: the Task the thread works on. */
  task?: string;
  /** Only on a notice line: the thread paused at its Task's limit, or a person let it continue. */
  hold?: "paused" | "continued";
  /** Only on a review line of a workflow thread (the critic of a loop, the checker or critic of a sweep). The core counts rounds from these. */
  verdict?: Verdict;
  /** Id of the agent proposal this line carries. The chat shows its confirm card under the line. */
  proposal?: string;
  /**
   * On an agent-to-agent line: how many such lines the request has used, this one included. It travels with
   * the line, so a request that crosses machines keeps one hop budget.
   */
  hops?: number;
  /** A graph the agent shows: the chat paints its timeline under the line, with these rows ringed. */
  graph?: { name: string; rows: string[] };
  /** A widget the agent shows: the chat paints its live card under the line. */
  widget?: { id: string };
  /** A paper artefact the agent read: the chat paints its claims as a small graph under the line. */
  paper?: string;
};

/** What a Task may use before its thread pauses and asks a person. Each is a limit; a missing one is the default. */
export type TaskLimit = { tokens?: number; usd?: number; days?: number };

/** What was used. `usd` is there only when an API key paid for it: a plan login has tokens, time and turns only. */
export type Usage = { tokens: number; ms: number; turns: number; usd?: number };

/** One Task's use, when its first turn ran, and the limit as it stands: the Task's own or the default, once per grant. */
export type TaskCost = Usage & { since?: number; grants: number; limit: Required<TaskLimit> };

export type CostState = { project: Usage; tasks: Record<string, TaskCost>; defaults: Required<TaskLimit> };

export type TrackedTaskKind = "goal" | "question";
/** `active`: an agent on the task is working right now. `idle`: open, nobody working. `complete`: in the archive. */
export type TrackedTaskStatus = "active" | "idle" | "complete";
/** One sentence on how a task is going. Text only. */
export type TrackedTaskReport = { at: number; agent?: string; text: string };

/**
 * A goal (something to do) or a question (something research answers), written as one plain sentence.
 * Tasks nest into a forest: a root has no `parent`. The `$code` in a message refers to the task.
 */
export type TrackedTask = {
  // The codeword: one word, or two joined by a hyphen, naming the subject (`damping`, `gamma-fit`). Unique in the forest.
  code: string;
  kind: TrackedTaskKind;
  text: string;
  // Code of the task above. Absent for a root.
  parent?: string;
  // What to optimize, in a few words.
  metric?: string;
  // For a question with a work log: the id of its research question (branch `q/<id>`). A rename leaves it alone.
  research?: string;
  // For a question: its research report, the latest one written.
  // Graphs handed to everyone on the task: they are in reach of its agents while it is open.
  graphs?: string[];
  researchReport?: ResearchReport;
  // A person's safety limit for this task. Absent means the defaults (`core/src/tasks/cost.ts`).
  limit?: TaskLimit;
  // The accepted brief: what the task means, in five fixed parts. Agents on the task read it every turn.
  brief?: TaskBrief;
  // An agent's brief or change that waits for a person: a first brief, or a change to Goal, Done looks like or Out of scope.
  briefProposal?: BriefProposal;
  // One line per saved change to the brief, newest last.
  briefChanges?: BriefChange[];
  // What the checker and the critic made of the report. Dropped when the report is written again.
  review?: { check?: TaskVerdict; critic?: TaskVerdict };
  // Channel members on the task, in the order they joined.
  agents: string[];
  createdAt: number;
  completedAt?: number;
  // One sentence, set when a person completes the task.
  outcome?: string;
  reports: TrackedTaskReport[];
};

/** Markdown with five `## ` parts: Goal, Done looks like, Out of scope, Known so far, Watch for. */
export type TaskBrief = { at: number; by?: string; text: string };
export type BriefProposal = TaskBrief & { why: string };
export type BriefChange = { at: number; by?: string; why: string };

/** One verdict on a report, with the member and model that gave it. */
export type ReviewVerdict = "approve" | "revise";
export type TaskVerdict = { at: number; by: string; model?: string; verdict: ReviewVerdict; text: string };

/**
 * One result of checking a report. `source` and `quote` are hard: a `fail` means the report cannot be trusted.
 * `link` and `number` only `warn`. `subject` is the key, quote, address or number, and `detail` says what went wrong.
 */
export type EvidenceLine = {
  kind: "source" | "quote" | "link" | "number";
  state: "ok" | "warn" | "fail";
  subject: string;
  detail?: string;
};

/** The output of a question: Markdown for a person to read, written by an agent with `write_report`. */
export type ResearchReport = { at: number; agent?: string; text: string };

/**
 * What an agent suggests. It waits for a person, like a suggested tag, and is never a task until accepted.
 * `new` is a task to add. `done` says a task is finished, with the outcome the agent would write.
 */
export type TrackedTaskProposal = {
  id: string;
  by: string;
  at: number;
} & ( // `code` is the codeword the agent suggests for the new task.
  | {
      type: "new";
      kind: TrackedTaskKind;
      code: string;
      text: string;
      parent?: string;
      metric?: string;
      brief?: string;
      graphs?: string[];
    }
  | { type: "done"; code: string; outcome: string }
);

export type TasksState = { tasks: TrackedTask[]; proposals: TrackedTaskProposal[] };

/** A codeword as people read it: `damping` is `Damping`, and `gamma-fit` is `Gamma-Fit`. It is stored and matched in lowercase. */
export const codeword = (code: string) => code.replace(/(^|-)[a-z]/g, (start) => start.toUpperCase());

/** A token count as people read it: `950`, `1.2k`, `48k`, `3.4M`. */
export const compactTokens = (tokens: number) =>
  tokens >= 1_000_000
    ? `${+(tokens / 1_000_000).toFixed(1)}M`
    : tokens >= 1_000
      ? `${tokens < 10_000 ? +(tokens / 1_000).toFixed(1) : Math.round(tokens / 1_000)}k`
      : String(tokens);

/** `tasks` in tree order, oldest first, each with its depth (a root is 0). A task whose parent is not in `tasks` is a root. */
export function taskTree(tasks: readonly TrackedTask[]): Array<{ task: TrackedTask; depth: number }> {
  const codes = new Set(tasks.map((task) => task.code));
  const rows: Array<{ task: TrackedTask; depth: number }> = [];
  const down = (parent: string | undefined, depth: number) => {
    for (const task of tasks) {
      if ((task.parent && codes.has(task.parent) ? task.parent : undefined) !== parent) continue;
      rows.push({ task, depth });
      down(task.code, depth + 1);
    }
  };
  down(undefined, 0);
  return rows;
}

/** Only `complete` is stored. `active` follows who is working right now, so there is no state to keep in sync. */
export function taskStatus(
  task: Pick<TrackedTask, "agents" | "completedAt">,
  working: readonly string[],
): TrackedTaskStatus {
  if (task.completedAt) return "complete";
  return task.agents.some((agent) => working.includes(agent)) ? "active" : "idle";
}

/** Agent-to-agent messages allowed for one user message before the channel stops and waits. */
/**
 * Whether this project's chat is shared with its other machines. `off`: not synced. `synced`: nothing waits.
 * `waiting`: `unsent` lines wait to go out. `offline`: the platform could not be reached.
 */
export type SyncStatus = { state: "off" | "synced" | "waiting" | "offline"; unsent: number };

/**
 * Where a synced project's agents run (placement is personal, per project: on the platform, not in git).
 * `machine` is this computer's id. An agent not in `placements` runs at `home`. `machines` names every
 * machine the project mentions plus the account's environments, which are the places an agent can go.
 */
export type SyncPlacement = {
  machine: string | null;
  home: string | null;
  placements: Record<string, string>;
  machines: Array<{ id: string; name: string; environment: boolean; online: boolean }>;
};

export const HOP_CAP = 12;
// A thread has its own budget of agent-to-agent messages, counted since the user's last line in it.
export const THREAD_HOP_CAP = 24;

/**
 * Who may address whom on the channel.
 * `central`: Lead is the hub. A worker may @ only Lead. Lead may @ anyone.
 * `full`: any member may @ any other member.
 * `custom`: only the drawn `links`. A missing `directed` flag means both ways.
 * A user message with no `@` still goes to Lead in every mode. The user may @ anyone.
 */
export type TopologyMode = "central" | "full" | "custom";

/** One allowed speech edge. `from` may address `to`. Without `directed`, `to` may address `from` too. */
export type TopologyLink = {
  from: string;
  to: string;
  directed?: boolean;
};

/** The `[channel]` table. `links` is kept when the mode is not `custom`, so a later custom session can restore it. */
export type ChannelTopology = {
  mode: TopologyMode;
  links: TopologyLink[];
};

/**
 * Live channel activity, pushed as `channel/event`.
 * `message`: a new line (also in `channel/history`).
 * `queue`: mentions waiting for a busy agent. `waiting` is how many are not running yet.
 * `hop`: hops used on the current user message. `waiting` means the cap stopped further delivery.
 */
export type ChannelEvent =
  | { kind: "message"; message: ChannelMessage }
  | { kind: "queue"; agent: string; waiting: number }
  // A turn started or ended. `thread` is where it ran, absent for the main channel.
  | { kind: "turn"; agent: string; working: boolean; thread?: string }
  | { kind: "hop"; hops: number; cap: number; waiting: boolean };

/**
 * A link in `[context] links`. `new`: never fetched; `fetching`; `cached`: its Markdown is in
 * the library row of `sourceId`; `error`: the last fetch failed, with the reason.
 */
export type LinkInfo = {
  url: string;
  state: "new" | "fetching" | "cached" | "error";
  title?: string;
  sourceId?: string;
  error?: string;
};

/** One tool call an agent made, as the detail view lists it. */
export type AgentToolCall = { id: string; title: string; kind?: string; status: ToolCallStatus };

/**
 * What a working agent is doing right now. Idle agents are absent from the list, so a quiet
 * channel stays quiet. `phaseAt` is when this phase started. The line's elapsed time uses it.
 */
export type ActivityPhase =
  | { kind: "thinking" }
  | { kind: "responding" }
  | { kind: "dreaming" }
  | { kind: "tool"; label: string }
  | { kind: "approval"; title: string }
  | { kind: "delegated"; agents: [string, ...string[]] }
  | { kind: "subagent"; label: string };

/** One recent tool call on the live activity, phrased the same way as the status line. */
export type ActivityTool = { id: string; label: string; status: ToolCallStatus };

/** A helper this agent spawned (Claude Code's Task tool), still part of its turn. */
export type ActivitySpawn = {
  id: string;
  type: string;
  description: string;
  status: "running" | "done" | "failed";
  /** Latest one-line note from that helper. */
  activity?: string;
};

/**
 * Latest `usage_update` on the open turn, for that one agent's session. `tokens` is its context window
 * in use, not a lifetime total, and `size` is the whole window, so `tokens / size` is how full it is.
 */
export type AgentUsage = {
  tokens: number;
  /** The model's full context window. Absent when the adapter does not report it. */
  size?: number;
  cost?: { amount: number; currency: string };
};

/** The shared live snapshot. Web and `lilac chat` both render `activityLine` of this. */
export type AgentActivity = {
  agent: string;
  startedAt: number;
  phaseAt: number;
  /** The prompt that opened the turn, clipped to one line. */
  task: string;
  phase: ActivityPhase;
  usage?: AgentUsage;
  tools: ActivityTool[];
  files: string[];
  subagents: ActivitySpawn[];
};

export type AgentNodeStatus = "running" | "done" | "failed";

/**
 * A node of the agent tree. A `turn` is one agent working on one prompt (the root, or a delegate's turn
 * under its caller). A `subagent` is a helper that agent launched itself (Claude Code's Task tool).
 */
export type AgentNode = {
  id: string;
  parent: string | null;
  // The lilac agent (`@name`) whose session this node ran in.
  agent: string;
  kind: "turn" | "subagent";
  // A turn's agent name, or the subagent's own type (`Explore`, `general-purpose`).
  type: string;
  // One line of what it was asked to do, and the (clipped) prompt it was given.
  description: string;
  prompt: string;
  status: AgentNodeStatus;
  // What it is doing right now: the latest tool call title, or the tail of its latest message.
  activity: string;
  startedAt: number;
  endedAt?: number;
  // Short summary of how it ended: the subagent's report, or the reason it failed.
  result?: string;
  tools: AgentToolCall[];
};

/** `source` is where the key comes from: `env` (the core's environment) or `file` (the app config dir). */
export type KeyStatus = { provider: string; envVar: string; source: string | null };

/**
 * A subscription login on the official CLI. `plan` means the adapter should run with no API key.
 * `absent` means an API key is the fallback. `detail` is a short phrase for Settings.
 */
export type LoginStatus = {
  harness: "claude" | "codex";
  state: "plan" | "absent";
  detail: string;
};

/** Where a skill folder lives. `project` is the lab. `app` is the library under the app config dir. */
export type SkillScope = "project" | "app";

/** A folder with a `SKILL.md` that teaches an agent a procedure. */
export type Skill = {
  name: string;
  description: string;
  // `lilac` for a first-party skill, `owner/repo/path` for a pinned one, `local` for one written here.
  // `app` for the app library. `claude`, `codex`, or `agents` for a folder those tools already read.
  source: string;
  scope: SkillScope;
  license?: string;
  error?: string;
};

/** A skill an agent suggested for itself: the `SKILL.md` body is `text`. */
export type SkillProposal = { agent: string; name: string; description: string; text: string };

/** A research question: a tweet-length summary, and the branch that holds its work. */
export type QuestionStatus = "open" | "answered" | "abandoned";
export type TaskStatus = "open" | "done";
export type FindingStatus = "proposed" | "accepted";

export type Question = {
  id: string;
  summary: string;
  status: QuestionStatus;
  branch: string;
  tasks: string[];
  related: string[];
  derived: string[];
};

export type Task = {
  id: string;
  question: string;
  summary: string;
  status: TaskStatus;
  findings: string[];
};

/** What a task revealed about its question. */
export type Finding = {
  id: string;
  question: string;
  task: string;
  summary: string;
  status: FindingStatus;
};

export type QuestionDetail = {
  question: Question;
  tasks: Array<{ task: Task; findings: Finding[] }>;
};

/** A question in the graph. `abandoned`: its branch is kept and unmerged, or the record says so. */
export type GraphQuestion = QuestionDetail & { abandoned: boolean };

export type ResearchGraph = { questions: GraphQuestion[] };

/** One commit on a question branch. Trailers repeat the links so history reads without opening records. */
export type QuestionCommit = {
  hash: string;
  subject: string;
  date: string;
  question?: string;
  task?: string;
  finding?: string;
  agent?: string;
  session?: string;
  run?: string;
  status?: string;
};

/**
 * A background run. `running` while its process lives; otherwise how it ended:
 * `finished` (exit 0), `failed` (non-zero exit), `stopped` (by the user), or
 * `lost` (it vanished without an exit code, e.g. the machine rebooted).
 */
export type RunState = "running" | "finished" | "failed" | "stopped" | "lost";

export type Run = {
  id: string;
  name: string;
  command: string;
  // Where it runs: "local" today. A cluster name later, with `jobId` set to the scheduler's job id.
  host: string;
  jobId?: string;
  pid?: number;
  state: RunState;
  startedAt: number;
  endedAt?: number;
  exitCode?: number;
  // Last line the run printed, for the one-line monitor row.
  lastLine: string;
};

/** One slice of an agent's context. `tokens` is an estimate (about four characters a token). */
export type ContextCategory = {
  id:
    | "profile"
    | "assigned-skills"
    | "skill-index"
    | "rules"
    | "style"
    | "summary"
    | "tasks"
    | "memory"
    | "notepad"
    | "thread-notes"
    | "conversation";
  label: string;
  tokens: number;
  /** 0 to 1 of the tokens in use (the legend and the table read this). */
  share: number;
  /** Itemised parts: each assigned skill, or the conversation split by speaker. */
  items?: { label: string; tokens: number }[];
};

/** A skill the agent has: `assigned` is in its profile in full, `available` is listed by name and description. */
export type AgentSkill = {
  name: string;
  description: string;
  kind: "assigned" | "available";
  tokens: number;
};

/** What an agent keeps: memory (true next week), notepad (true today), topic files, and a note per thread. */
export type MemoryScope = "memory" | "notepad" | "topic" | "thread";

/** Which of an agent's memory files a tool call means. `name` is the topic. */
export type MemoryCall = { agent: string; where: MemoryScope; name?: string };

/** The same, for a person looking at the files. `name` is the topic or thread id. */
export type MemoryTarget = { agent: string; scope: MemoryScope; name?: string };

/** One file in an agent's memory folder. Sizes are characters, so `size / limit` is how full it is. */
export type MemoryFile = {
  scope: MemoryScope;
  name?: string;
  /** The first line of a topic, for the list. */
  title: string;
  size: number;
  limit: number;
  /** When it was last written. Absent for a file that does not exist yet. */
  saved?: number;
};

/** A replaced version of a file. The id is what restore takes. */
export type MemoryVersion = { id: string; at: number };

/** The file after a save, in characters. */
export type MemorySaved = { size: number; limit: number };

/** Why a dream ran: once a day, early because the context was full, or because a person asked. */
export type DreamReason = "daily" | "full" | "manual";

export type DreamRecord = {
  at: number;
  /** Absent in a record written before dreams had reasons. */
  reason?: DreamReason;
  backup: string;
  beforeTokens: number;
  afterTokens: number;
};

/** Result of `agents/dream`. `skipped` changes nothing. */
export type DreamResult =
  | { status: "dreamed"; record: DreamRecord }
  | { status: "skipped"; reason: "busy" | "request" | "empty reply" | "no context" };

/** Everything Lilac knows about one agent's context. The harness's own base prompt is not counted. */
export type AgentAnalysis = {
  agent: string;
  harness: Harness;
  /** True while a session has been introduced, so the conversation and summary are really in context. */
  live: boolean;
  /** Always true: counts are character estimates, not the harness's tokenizer. */
  estimated: true;
  totalTokens: number;
  /** The model's full context window in tokens, and whether it is a guess for this harness or model. */
  windowTokens: number;
  windowEstimated: boolean;
  categories: ContextCategory[];
  skills: AgentSkill[];
  busy: boolean;
  lastDream?: DreamRecord;
};
