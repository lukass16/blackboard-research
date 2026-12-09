import type { RosterSnapshot } from "../protocol.js";

/**
 * The control plane's wire contract, v1, as types. The control plane lives in `lukass16/lilac-platform`;
 * its contract (the source of truth) is `internal/phase2/wire-contract.md` in the project store. Section
 * numbers below refer to it. Types only, plus the close codes, so the web app can import this file too.
 */

/** §3. One login: a credential on one computer. A machine that ran `lilac worker` is also an environment. */
export type Machine = {
  id: string;
  name: string;
  client: "cli" | "app" | "web";
  createdAt: string;
  lastSeenAt: string | null;
  online: boolean;
  isEnvironment: boolean;
  /** The machine whose token made this call: this computer. */
  current: boolean;
};

/** §4. What a worker reports about its machine in `hello`. */
export type WorkerFacts = {
  hostname: string;
  os: string;
  arch: string;
  cpus: number;
  memoryBytes: number;
  gpus: Array<{ name: string; memoryBytes?: number }>;
  scheduler: "slurm" | null;
  lilacVersion: string;
  sandbox: "available" | "unavailable";
};

/** §4. One project on an environment. `path` is its identity there. `open`: a core runs for it. */
export type ProjectInfo = { path: string; name: string; open: boolean; runningAgents: number };

/** §4. A machine that has connected as a worker. Facts and projects are kept while it is offline. */
export type Environment = {
  id: string;
  name: string;
  kind: "machine" | "cluster" | "cloud";
  online: boolean;
  lastSeenAt: string | null;
  protocolVersion: number | null;
  facts: WorkerFacts | null;
  projects: ProjectInfo[];
  runningAgents: number;
};

/** §0. `GET /v1/meta`: which protocol versions this server accepts. */
export type ServerMeta = {
  service: string;
  apiVersion: number;
  protocol: { current: number; min: number };
  siteUrl: string;
};

/** §2. `POST /v1/login/start`. `deviceCode` is a secret; show only `userCode` and the URL. */
export type LoginStart = {
  deviceCode: string;
  userCode: string;
  verificationUrl: string;
  verificationUrlComplete: string;
  expiresIn: number;
  interval: number;
};

/** §2. `POST /v1/login/poll`. `approved` is answered once; the token is not shown again. */
export type LoginPoll =
  | { status: "pending" }
  | { status: "slow_down"; interval: number }
  // An agent login (`lilac-graph login`) gets an API token; machineId is then that token's id.
  | { status: "approved"; machineId: string; token: string; userId: string }
  | { status: "denied" }
  | { status: "expired" };

/** §6. `POST /v1/environments/:id/streams`. `url` holds a one-time ticket: a secret, never logged. */
export type StreamTicket = { streamId: string; url: string; expiresIn: number };

/** §5. Control frames, server to worker. */
export type ServerFrame =
  | { type: "welcome"; machineId: string; heartbeatSeconds: number }
  | { type: "ping" }
  | { type: "stream.open"; streamId: string; project: { path: string }; encryption: string }
  | { type: "request"; id: string; method: string; params: Record<string, unknown> };

/** §5. Control frames, worker to server. */
export type WorkerFrame =
  | { type: "hello"; protocolVersion: number; facts: WorkerFacts; projects: ProjectInfo[] }
  | { type: "projects"; projects: ProjectInfo[] }
  | { type: "pong" }
  | { type: "response"; id: string; result?: unknown; error?: { code: string; message: string } }
  | { type: "stream.error"; streamId: string; code: string; message: string };

/** Git URLs a worker clones (§4 `gitUrl`): https and ssh. Local paths and git's `ext::` helpers are refused. */
export function isCloneUrl(url: string) {
  return /^(https:\/\/|ssh:\/\/|[\w.-]+@[\w.-]+:)[^\s]+$/.test(url);
}

/** §7. WebSocket close codes the clients act on. */
export const CLOSE = {
  malformed: 4000,
  tokenInvalid: 4001,
  revoked: 4003,
  ticketInvalid: 4004,
  replaced: 4009,
  protocolUnsupported: 4010,
  environmentOffline: 4011,
  projectFailed: 4012,
  timeout: 4408,
} as const;

/** What to tell the person when a socket closes with `code`, if it is one that needs them. */
/**
 * The worker's `stream.error` message when a project's core is not up yet. The relay waits only 15 s for the
 * worker to dial back (§5), and a first open that builds a Python environment takes longer, so the stream
 * fails with this and the app retries while the core keeps starting.
 */
export const CORE_STARTING = "The project is still starting on this environment; try again in a moment.";

/** A close the app should retry quietly rather than show. */
export const isCoreStarting = (code: number, reason: string) =>
  code === CLOSE.projectFailed && reason.includes(CORE_STARTING);

/** A WebSocket close reason holds at most 123 bytes of UTF-8; longer text is cut, never split mid-character. */
export function closeReason(text: string): string {
  let reason = text;
  while (Buffer.byteLength(reason) > 123) reason = reason.slice(0, -1);
  return reason;
}

export function closeMessage(code: number, reason = ""): string | undefined {
  if (code === CLOSE.tokenInvalid || code === CLOSE.revoked)
    return "This machine is signed out or was revoked. Run `lilac login`.";
  if (code === CLOSE.protocolUnsupported)
    return `This Lilac is not supported by the server. Run \`lilac update\`. ${reason}`.trim();
  if (code === CLOSE.environmentOffline) return "The environment went offline.";
  if (code === CLOSE.projectFailed) return `The environment could not open the project. ${reason}`.trim();
  if (code === CLOSE.replaced) return "Another `lilac worker` on this machine took over.";
}

/** §10. A saved team. The platform stores the snapshot as is and keeps the last 10 versions. */
export type RosterRef = { name: string; version: number };

export type Roster = {
  name: string;
  version: number;
  snapshot: RosterSnapshot;
  /** A label only: where this roster was copied from. */
  forkOf?: RosterRef;
  /** When the version read was saved. */
  updatedAt: string;
};

/** `GET /v1/rosters`: one per roster, by name. `agents` is what a card shows. */
export type RosterSummary = {
  name: string;
  version: number;
  forkOf?: RosterRef;
  updatedAt: string;
  agents: { name: string; color: string | null; coordinator: boolean }[];
};

/** `GET /v1/rosters/:name/versions`: at most 10, newest first. */
export type RosterVersion = { version: number; createdAt: string; note: string };

/** `PUT /v1/rosters/:name`. `baseVersion` 0 creates. A stale one is a 409 `stale` that names the current version. */
export type RosterSave = { baseVersion: number; snapshot: RosterSnapshot; note?: string; forkOf?: RosterRef };

/**
 * Project sync (platform contract: `internal/project-sync-contract.md`). One synced project: its chat lines are
 * numbered 1..`seq`, so `seq` is also the line count. `home` and `placements` say where agents run: an agent
 * not listed runs at home, and `rev` bumps when either changes.
 */
export type SyncProject = {
  id: string;
  name: string;
  seq: number;
  createdAt: string;
  updatedAt: string;
  home: string | null;
  placements: Record<string, string>;
  rev: number;
};

/** `PATCH /v1/projects/:id`. `placements` merges: a machine id places an agent, `null` sends it back home. */
export type SyncPatch = { name?: string; home?: string | null; placements?: Record<string, string | null> };

/** A line as a client sends it. `data` is the scrubbed `channel.jsonl` line; the server never parses it. */
export type SyncLineIn = { id: string; data: string };

/** A line as the platform hands it back, numbered in the order it received them. */
export type SyncLine = SyncLineIn & { seq: number; receivedAt: string };

/** `GET /v1/projects/:id/lines?after=<n>&limit=&wait=<seconds>`. `seq` is the project's newest number. */
export type SyncPull = { seq: number; lines: SyncLine[] };

/** `POST /v1/projects/:id/lines`: 1 to 500 lines. A line whose id is known is skipped, so a retry adds nothing. */
export type SyncSend = { lines: SyncLineIn[] };

/** What a send reports: the project's newest number, and how many of the batch were new. */
export type SyncSent = { seq: number; added: number };

/** Graph sync (lilac-platform `packages/shared`). A row is one Markdown file; the server never parses it. */
export type GraphRow = {
  id: string;
  list: string; // backlog, items or archive
  format: string; // md today
  content: string; // the row file, byte for byte
  columns: Record<string, unknown>; // the frontmatter as JSON, for the site. Key order is not kept
  rev: number; // the graph rev that last changed this row
};

/** `GET /v1/graphs/:name?since=<rev>`: the rows changed after `since`, archived ones included. */
export type GraphPull = { rev: number; config: string; rows: GraphRow[] };

/** `POST /v1/graphs/:name/push`. `baseRev` 0 creates the graph. `config` is the full graph.toml. */
export type GraphPush = {
  baseRev: number;
  config: string;
  rows: Array<Pick<GraphRow, "id" | "list" | "content" | "columns"> & { format?: string }>;
};

export type GraphPushResult = { rev: number };

/**
 * A row's files (lilac-platform PR 24). The server records them in two optional row columns:
 * `artefact: { sha256, bytes }` and `pdf: { sha256, bytes, from }`. A write must name the hash it read.
 */
export type FileWritten = { sha256: string; bytes: number; rev: number };
export type PdfLink = { sha256: string; bytes: number; source: string; url: string; expiresIn: number };

/** A PDF's conversion to an artefact on the platform (`/v1/conversions`), and why it stopped if it did. */
export type Conversion = {
  state: "no_pdf" | "queued" | "converting" | "ready" | "failed" | "over_cap";
  error?: string;
};

/** A queued PDF conversion: `id` is the PDF's sha256. */
export type PdfJob = Conversion & { id: string };

/**
 * The graph service (lilac-platform graph-service): the door an outside agent uses with an API token
 * (`lilac_at_...`). One loop, `map` then `search` then `read` then follow links, and two writes, `add` and
 * `set`. The contract is `internal/graph-service-contract.md` in the project store. Groups are tags: a
 * row's first tag is its place in the tree.
 */

/** `GET /v1/graphs`: a graph the token reaches, with its one line `about` ("" when unset). */
export type ServiceGraph = { name: string; rev: number; rowCount: number; updatedAt: string; about: string };

/** A person's verdict on a source. The service sinks `rejected` rows below every other hit. */
export type Review = "not_reviewed" | "accepted" | "rejected";

/** One group of the tree: a path such as `tasks/design`, one line on what belongs there, and its row count. */
export type MapGroup = { path: string; about: string; count: number; groups: MapGroup[] };

/** `GET .../map`: what a graph is about, its groups, its newest rows, its size and how far digests reach. */
export type GraphMap = {
  name: string;
  about: string;
  /** The graph's page on the site. */
  url: string;
  rev: number;
  rows: number;
  /** Rough size of all the text. `small` (under 150,000) tells an agent it can read everything. */
  tokens: number;
  small: boolean;
  groups: MapGroup[];
  newest: { row: string; title: string; date: string; url: string }[];
  digests: { rows: number; missing: number; stale: number };
  kinds: { kind: string; rows: number }[];
  /** The digest tables in use and the columns writers gave them, so the next writer copies them. */
  tables: { name: string; rows: number; entries: number; columns: string[] }[];
  /** Only with `group`, `kind` or `rows`: one card a row within the budget; `more` did not fit. */
  cards?: RowCard[];
  more?: number;
};

/** A row in a list: its kind, group and one-line gist (its summary when it has no digest). */
export type RowCard = {
  row: string;
  title: string;
  kind: string;
  group: string;
  gist: string;
  date: string;
  review: Review;
  url: string;
};

/** `GET .../entries?table=`: one digest table across rows. `more` entries did not fit the budget. */
export type TableList = {
  table: string;
  columns: string[];
  entries: { row: string; title: string; entry: string; cells: string[] }[];
  more: number;
  tokens: number;
};

/** `GET .../digests`: the rows a writer could digest, with the size of each row's own text. */
export type DigestWork = {
  rows: {
    row: string;
    title: string;
    state: "missing" | "stale" | "problems" | "ok";
    tokens: number;
    url: string;
  }[];
};

/** Where a row with a new digest or summary could go: its nearest rows, rows its digest names, links so far, groups. */
export type Placement = {
  near: { row: string; title: string; group: string; gist: string; similarity: number }[];
  named: { row: string; title: string }[];
  linked: { row: string; relation: "related" | "cites" }[];
  groups: { path: string; about: string; near: number }[];
};

/**
 * One passage a search found: its row, which part of it, and why it matched. A hit from a row's digest is a `card`
 * (its text is the gist) or one `entry` of a digest table (the whole entry, with its address); else a `passage`.
 */
export type PassageHit = {
  row: string;
  title: string;
  part: number;
  heading: string;
  unit: "passage" | "entry" | "card";
  /** An entry's address, such as `tasks/dynamic-interaction-suite`; empty unless `unit` is `entry`. */
  entry: string;
  /** The row's digest kind (`benchmark`); empty when the row has no digest. */
  kind: string;
  text: string;
  why: "words" | "meaning" | "words+meaning";
  review: Review;
  url: string;
};

/** A row one step from the best hits, marked with the row it was reached from. */
export type LinkedRow = {
  row: string;
  title: string;
  via: string;
  relation: "related" | "cites";
  url: string;
};

/** `GET .../passages?q=&limit=&budget=&exact=`. `semantic` is false when only words could be used. */
export type ServiceSearch = {
  semantic: boolean;
  tokens: number;
  hits: PassageHit[];
  linked: LinkedRow[];
  /** With a filter: how many of the best hits it left out. */
  elsewhere?: number;
};

/** A row's digest as `read` shows it: facts, and each table with its size (read it with `?table=`). */
export type RowDigest = {
  kind: string;
  also: string[];
  gist: string;
  facts: { name: string; value: string }[];
  tables: { name: string; columns: string[]; entries: number; tokens: number }[];
  /** Who wrote it and when. `stale` means the row's text or files changed since. */
  by: string;
  at: string;
  stale: boolean;
  problems: string[];
};

/** `GET .../rows/:id?table=tasks` or `?entry=tasks/slug`: the whole table, or one line of it. */
export type TableRead = {
  id: string;
  table: string;
  columns: string[];
  entries: { entry: string; cells: string[] }[];
  url: string;
};

/** `GET .../rows/:id`: one row, its links, and the list of its parts. */
export type ServiceRow = {
  id: string;
  title: string;
  kind: string;
  list: string;
  url: string;
  tags: string[];
  links: string[];
  summary: string;
  note: string; // the owner's own notes; a token never changes them
  /** A person's verdict, their own take, and the AI fields they rewrote (`summary`, `digest`). Authoritative; a token cannot write them. */
  review?: Review;
  human_note?: string;
  human_edited?: string[];
  related: { row: string; title: string }[];
  cites: { row: string; title: string }[];
  original: { path: string; type: string; bytes: number } | null;
  digest: RowDigest | null;
  /** Consecutive passages under one heading are one entry, `part` to `to`. */
  parts: { part: number; to: number; heading: string; tokens: number }[];
};

/** `GET .../rows/:id?part=n` or `?part=a-b`: the text of one part, or of a range ending at `to`. */
export type RowPart = {
  id: string;
  part: number;
  to: number;
  of: number;
  heading: string;
  text: string;
  url: string;
};

/** `PATCH .../rows/:id`. Only the named fields change, and a list replaces the whole list. */
export type RowEdit = {
  title?: string;
  summary?: string;
  /** The row's `## Digest` section, up to 12,000 characters. Empty text removes it. */
  digest?: string;
  tags?: string[];
  related?: string[];
};

/**
 * The answer to a `PATCH`. `suggested` lists the tags written as proposals, for a row the token did not add. `digest`
 * is there when a digest was sent: the problems it has (it is stored regardless).
 */
export type RowEdited = {
  id: string;
  rev: number;
  suggested: string[];
  digest?: { problems: string[] };
  /** Sent when a digest or summary was; where the row could go. */
  placement?: Placement;
};

/** `POST .../rows`: a row for a web link. The same link twice is one row. */
export type LinkWrite = { id: string; created: boolean; rev: number };

/** `POST /v1/api-tokens` with the app login: a token for one graph. `token` is shown once; only a hash is kept. */
export type ApiTokenMade = {
  apiToken: { id: string; name: string; graphs: string[] | null; readOnly: boolean };
  token: string;
};

/** `GET .../files`: every original in a graph, so a client uploads only the paths whose hash differs. */
export type FileListing = { files: { path: string; row: string; sha256: string; bytes: number }[] };

/** `PUT .../files?path=&group=`, body the file's bytes. The same bytes at the same path change nothing. */
export type FileWrite = {
  id: string;
  created: boolean;
  changed: boolean;
  sha256: string;
  bytes: number;
  rev: number;
};
