import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { DEFAULT_SERVER, normalizeServer } from "../../remote/account.js";
import { ApiError, type ControlPlane, controlPlane, type Fetch } from "../../remote/api.js";
import type {
  GraphMap,
  MapGroup,
  PassageHit,
  Placement,
  Review,
  RowEdit,
  RowPart,
  ServiceRow,
  TableList,
  TableRead,
} from "../../remote/wire.js";
import { GraphError } from "../error.js";
import { collectFiles, contentType, linkedPaths, type Skipped, type Upload } from "./files.js";
import { DIGEST_GUIDE, GUIDE } from "./guide.js";
import {
  configDir,
  dropPending,
  readPending,
  readSavedToken,
  savePending,
  saveToken,
} from "./token-store.js";

/**
 * The graph service verbs: `login`, `graphs`, `new`, `map`, `table`, `search`, `read`, `digest`, `set`, `group`, `add`, `guide`. They go
 * straight to the platform with an API token: `LILAC_API_TOKEN`, else the key `login` saved. So an agent needs no
 * clone, and the person only approves a link. The same table
 * runs as `lilac graph <verb>` when the token is set, and alone as the `lilac-graph` package.
 *
 * Built for agents: `--json` on every command, no prompts, no flag ever takes the token, writes take
 * `--dry-run`, and every error names the next step. Exit codes are 0 done, 1 error, 2 bad usage, 4 not found.
 */

/** Every flag any verb takes. Each verb declares which of these it accepts. */
type Flags = {
  graph?: string;
  json?: boolean;
  "dry-run"?: boolean;
  about?: string;
  summary?: string;
  title?: string;
  group?: string; // `set`: the row's place in the tree, its first tag; `map`, `search`, `table`: keep one group
  kind?: string; // `map`, `search`, `table`: keep rows with this digest kind
  in?: string; // `search`: keep entries of one digest table
  columns?: string; // `table`: the columns to keep besides the first, comma-separated
  match?: string; // `table`: words every entry must contain
  rows?: boolean; // `map`: one card for every row
  missing?: boolean; // `digest`: list the rows that need a digest
  relate?: string[]; // repeatable, and each may be a comma list
  budget?: string;
  limit?: string;
  exact?: boolean;
  "include-rejected"?: boolean; // `search`: also show sources a person rejected
  part?: string;
  table?: string; // `read`: one table of the row's digest
  entry?: string; // `read`: one entry of it, `<table>/<name>`
  file?: string; // `digest`: where the digest text is, or `-` for standard input
  name?: string; // `login`: the agent's name, shown on the approve page and on what it adds
  wait?: boolean;
};

/** What a verb gets: the platform client (made on first use), the picked graph, and where to run. */
export type Call = {
  api: () => ControlPlane;
  graph: () => string;
  args: string[];
  flags: Flags;
  cwd: string;
  prog: string;
  /** For `login`: the server, an unauthenticated client, where keys are kept, and a clock to wait with. */
  server: string;
  anonymous: () => ControlPlane;
  configDir: string;
  sleep: (ms: number) => Promise<void>;
  /** For `digest --file -`: the text piped to standard input. */
  stdin: () => Promise<string>;
};

export type Command = {
  usage: string;
  options: Record<string, { type: "string" | "boolean"; multiple?: boolean }>;
  args: [min: number, max: number];
  run: (call: Call) => Promise<string>;
};

const ABOUT_MAX = 160;
const MAX_DIGEST = 12_000;
export const DEFAULT_SEARCH_BUDGET = 2000;
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export const GRAPH = { graph: { type: "string" } } as const;
export const JSON_OUT = { json: { type: "boolean" } } as const;
export const DRY_RUN = { "dry-run": { type: "boolean" } } as const;

/** Print JSON, or the text a person reads. */
export const render = (flags: Flags, value: unknown, text: () => string) =>
  flags.json ? JSON.stringify(value, null, 2) : text();

/** Repeated flags and comma lists both mean a list: `--relate a --relate b` is `--relate a,b`. */
const asList = (value: string[] | undefined) => value?.flatMap((entry) => entry.split(",")).filter(Boolean);

/** A failed request as an error that says what to do next. The server's own message follows. */
export function explain(error: unknown, prog: string, server: string): never {
  if (!(error instanceof ApiError)) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new GraphError(`Cannot reach ${server}: ${reason}. Check the connection and LILAC_SERVER.`);
  }
  const next: Record<number, [string, 1 | 4]> = {
    401: [`The key was refused. Run \`${prog} login\` again, or check LILAC_API_TOKEN.`, 1],
    403: [
      "This token may not do that: it is read-only, or limited to other graphs. Make a token that can, in Settings on the site.",
      1,
    ],
    404: [`Not found. \`${prog} graphs\` lists the graphs this token reaches, \`${prog} map\` the rows.`, 4],
    409: ["Someone else changed it first. Run the command again.", 1],
    413: ["Too large. A file is at most 50 MB.", 1],
    429: ["Too many requests. Wait a moment, then run the command again.", 1],
  };
  // A person rewrote this text: running again changes nothing, so say to leave it.
  if (error.code === "human_edited")
    throw new GraphError(
      "A person rewrote this text, so it is theirs and a key cannot change it. Leave it as it is; their text is authoritative.",
      1,
    );
  const [hint, code] = error.code === "exists" ? ["", 1 as const] : (next[error.status] ?? ["", 1 as const]);
  // A 403 message from the server already says why and what to do; the generic hint is only a fallback.
  const useHint = error.status !== 403 || !error.message;
  throw new GraphError([error.message.replace(/\.$/, ""), useHint && hint].filter(Boolean).join(". "), code);
}

/** ` [accepted]` or ` [rejected]`: a person's verdict, shown beside a row. Not reviewed shows nothing. */
const reviewMark = (review?: Review) =>
  review === "accepted" || review === "rejected" ? ` [${review}]` : "";

/** The group tree, one line per group, indented by depth: path, row count, and its line. */
const renderGroups = (groups: MapGroup[], indent = ""): string[] =>
  groups.flatMap((group) => [
    `${indent}${group.path}  (${group.count})${group.about ? `  ${group.about}` : ""}`,
    ...renderGroups(group.groups, `${indent}  `),
  ]);

function renderMap(map: GraphMap): string {
  const kilo = `~${Math.round(map.tokens / 1000)}k tokens`;
  const size = map.small
    ? `${kilo}: small enough to read whole. \`read\` every row, no search needed.`
    : `${kilo}: too big to read whole. \`search\`, then \`read\` one part.`;
  const groups = renderGroups(map.groups);
  const newest = map.newest.map((row) => `  ${row.row}  ${row.title}  ${row.date}`);
  // What digests give the graph: coverage, the kinds, and the tables with the columns writers used.
  const { digests, kinds, tables } = map;
  const digested = digests
    ? [
        "",
        `Digests: ${digests.rows} of ${map.rows} rows${digests.missing || digests.stale ? ` (${digests.missing} missing, ${digests.stale} stale)` : ""}`,
        ...(kinds.length ? [`Kinds: ${kinds.map(({ kind, rows }) => `${kind} ${rows}`).join(", ")}`] : []),
        ...tables.map(
          (table) =>
            `Table ${table.name.toLowerCase()}: ${table.entries} entries in ${table.rows} rows (${table.columns.join(", ")})`,
        ),
      ]
    : [];
  // Cards, one row each, when the map was narrowed by --group, --kind or --rows.
  const cards = map.cards
    ? [
        "",
        `Rows (${map.cards.length}${map.more ? ` of ${map.cards.length + map.more}` : ""}):`,
        ...map.cards.map(
          (card) =>
            `  ${card.row}  ${card.kind || "-"}  ${card.group || "-"}${reviewMark(card.review)}  ${card.gist}`,
        ),
        ...(map.more
          ? [`${map.more} more not shown: narrow with --group or --kind, or raise --budget.`]
          : []),
      ]
    : [];
  return [
    `${map.name}${map.about ? `  ${map.about}` : ""}`,
    map.url,
    `${map.rows} ${map.rows === 1 ? "row" : "rows"}, ${size}`,
    ...digested,
    ...(groups.length ? ["", "Groups:", ...groups] : []),
    ...(newest.length ? ["", "Newest:", ...newest] : []),
    ...cards,
  ].join("\n");
}

/** A hit with what it is (a part, a digest card, or one table entry) and the `read` that opens it. */
function renderHit(hit: PassageHit, rank: number, prog: string): string {
  const [what, next] =
    hit.unit === "entry"
      ? [`${hit.kind}  entry ${hit.entry}`, `--table ${hit.entry.split("/")[0]}`]
      : hit.unit === "card"
        ? [`${hit.kind}  card`, ""]
        : [`part ${hit.part} "${hit.heading}"`, `--part ${hit.part}`];
  return [
    `${rank}. ${hit.row}  ${hit.title}${reviewMark(hit.review)}  ${what}  (${hit.why})`,
    `   ${hit.text.replace(/\s+/g, " ")}`,
    `   read: ${prog} read ${hit.row}${next && ` ${next}`}`,
    `   ${hit.url}`,
  ].join("\n");
}

/** A row's digest: what it is, its facts, its tables with sizes, who wrote it, and what is wrong with it. */
function renderDigest(digest: NonNullable<ServiceRow["digest"]>, byPerson: boolean): string {
  const also = digest.also.length ? `, also ${digest.also.join(", ")}` : "";
  const tables = digest.tables.map(
    (table) =>
      `  ${table.name.toLowerCase()}  ${table.entries} ${table.entries === 1 ? "entry" : "entries"}, ~${table.tokens} tokens  (${table.columns.join(", ")})`,
  );
  return [
    `Digest (${digest.kind}${also}): ${digest.gist}`,
    ...digest.facts.map((fact) => `  ${fact.name}: ${fact.value}`),
    ...(tables.length ? ["Tables (read with --table <name>, or --entry <table>/<name>):", ...tables] : []),
    `Written by ${digest.by || "someone"}${digest.at ? ` on ${digest.at}` : ""}${digest.stale ? ". Stale: the row's text or files changed since." : "."}`,
    ...(byPerson ? ["Rewritten by a person: leave it as it is."] : []),
    ...(digest.problems.length ? ["Problems:", ...digest.problems.map((problem) => `  ${problem}`)] : []),
  ].join("\n");
}

/** The flags the user gave, by name, as query keys. */
const pickQuery = (flags: Flags, keys: (keyof Flags)[]): Record<string, string> =>
  Object.fromEntries(keys.flatMap((key) => (flags[key] === undefined ? [] : [[key, String(flags[key])]])));

/** One table across rows: each line is its row, its address and its cells. */
const renderTableList = (list: TableList) =>
  [
    `${list.table}: ${list.entries.length} ${list.entries.length === 1 ? "entry" : "entries"}${list.more ? `, ${list.more} more not shown (narrow with --kind, --group or --match, or raise --budget)` : ""}`,
    `columns: ${list.columns.join(" | ")}`,
    ...list.entries.map((line) => `${line.row}  ${line.entry}  ${line.cells.join(" | ")}`),
  ].join("\n");

/** The service's placement block as the next step: near rows, rows the digest names, groups, and a `set` to run. */
function renderPlacement(placement: Placement, id: string, prog: string): string {
  const relate = [
    ...new Set([
      ...placement.named.map((row) => row.row),
      ...placement.near.slice(0, 2).map((row) => row.row),
    ]),
  ];
  const group = placement.groups[0]?.path;
  return [
    "Place the row. Nearest rows:",
    ...placement.near.map((row) => `  ${row.row}  ${row.group || "-"}  ${row.gist}`),
    ...(placement.named.length
      ? [`Named in the digest: ${placement.named.map((row) => row.row).join(", ")}`]
      : []),
    ...(placement.linked.length
      ? [`Linked so far: ${placement.linked.map((link) => `${link.row} (${link.relation})`).join(", ")}`]
      : []),
    ...(placement.groups.length
      ? [
          "Groups of those rows:",
          ...placement.groups.map((entry) => `  ${entry.path}  ${entry.near} near  ${entry.about}`),
        ]
      : []),
    `Then: ${prog} set ${id}${group ? ` --group ${group}` : ""}${relate.length ? ` --relate ${relate.join(",")}` : ""}`,
  ].join("\n");
}

/** One table, or one entry, as lines of `address  cell | cell`. */
const renderTable = (read: TableRead) =>
  [
    `${read.id}, ${read.table}: ${read.entries.length} ${read.entries.length === 1 ? "entry" : "entries"}`,
    read.url,
    "",
    `columns: ${read.columns.join(" | ")}`,
    ...read.entries.map(({ entry, cells }) => `${entry}  ${cells.join(" | ")}`),
  ].join("\n");

export function renderRow(row: ServiceRow): string {
  const fields: [string, string | string[] | undefined][] = [
    ["id", `${row.id} (${row.kind}, ${row.list})`],
    ["review", row.review === "not_reviewed" ? undefined : row.review],
    // The first tag is the row's place in the tree; the rest are other groups it belongs to.
    ["group", row.tags[0]],
    ["also in", row.tags.slice(1)],
    ["links", row.links],
    ["related", row.related.map((other) => other.row)],
    ["cites", row.cites.map((other) => other.row)],
    ["file", row.original ? `${row.original.path} (${row.original.bytes} bytes)` : undefined],
    ["url", row.url],
  ];
  const lines = fields
    .filter(([, value]) => value?.length)
    .map(([key, value]) => `${key}: ${Array.isArray(value) ? value.join(", ") : value}`);
  const parts = row.parts.map((part) => `  ${partRange(part)}  ${part.heading}  (~${part.tokens} tokens)`);
  const sections = [
    row.human_note && `Human note (a person's take, authoritative): ${row.human_note}`,
    row.summary &&
      `Summary${row.human_edited?.includes("summary") ? " (rewritten by a person)" : ""}: ${row.summary}`,
    row.digest && renderDigest(row.digest, row.human_edited?.includes("digest") === true),
    row.note && `Notes (the owner's): ${row.note}`,
    parts.length > 1 && `Parts (read with --part <n>, or a range like 2-4):\n${parts.join("\n")}`,
  ].filter(Boolean);
  return [row.title, ...lines, ...sections.flatMap((section) => ["", section])].join("\n");
}

const partRange = (part: { part: number; to: number }) =>
  part.to > part.part ? `${part.part}-${part.to}` : `${part.part}`;

const renderPart = (part: RowPart) =>
  `${part.id}, part ${partRange(part)} of ${part.of}, ${part.heading}\n${part.url}\n\n${part.text}`;

/** `--budget` and `--limit` take a whole number in the service's range; anything else is a usage error. */
function wholeNumber(name: string, value: string, min: number, max: number): number {
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max)
    throw new GraphError(`--${name} is a whole number from ${min} to ${max}.`, 2);
  return number;
}

/** Apply `+a`, `-b`, `c` to a list: `+` and a bare name add, `-` removes. Order and other entries stay. */
function editList(current: string[], changes: string[]): string[] {
  let next = [...current];
  for (const change of changes) {
    if (change.startsWith("-")) next = next.filter((entry) => entry !== change.slice(1));
    else {
      const entry = change.replace(/^\+/, "");
      if (!next.includes(entry)) next.push(entry);
    }
  }
  return next;
}

export const COMMANDS: Record<string, Command> = {
  // Two steps, because an agent's shell often shows nothing until a command ends: `login` prints the link
  // and returns, the agent shows it to the person, then `login --wait` collects the key once they approve.
  login: {
    usage: 'login [--name "<agent name>"] [--graph <existing graph>] [--wait] [--json]',
    options: { ...JSON_OUT, ...GRAPH, name: { type: "string" }, wait: { type: "boolean" } },
    args: [0, 0],
    async run({ anonymous, server, configDir: dir, sleep, flags, prog }) {
      if (!flags.wait) {
        const name = (flags.name ?? "").trim().slice(0, 100) || "Agent";
        const start = await anonymous().loginStart({
          machineName: name,
          client: "agent",
          os: process.platform,
          arch: process.arch,
          ...(flags.graph ? { graphs: [flags.graph] } : {}),
        });
        await savePending(dir, {
          server,
          deviceCode: start.deviceCode,
          userCode: start.userCode,
          url: start.verificationUrlComplete,
          expiresAt: Date.now() + start.expiresIn * 1000,
          interval: start.interval,
        });
        const minutes = Math.round(start.expiresIn / 60);
        return render(
          flags,
          { url: start.verificationUrlComplete, code: start.userCode, expiresIn: start.expiresIn },
          () =>
            [
              "Ask the user to open this link, sign in and approve:",
              `  ${start.verificationUrlComplete}`,
              `Code: ${start.userCode}. It expires in ${minutes} minutes.`,
              `Then run \`${prog} login --wait\`.`,
            ].join("\n"),
        );
      }
      const pending = await readPending(dir);
      if (!pending || pending.server !== server)
        throw new GraphError(`No login is waiting. Run \`${prog} login\` first.`);
      let interval = pending.interval;
      while (Date.now() < pending.expiresAt) {
        const poll = await anonymous().loginPoll(pending.deviceCode);
        if (poll.status === "approved") {
          const file = await saveToken(dir, server, { token: poll.token, name: flags.name ?? "" });
          await dropPending(dir);
          return render(flags, { status: "approved", file }, () =>
            [
              `Logged in. The key is saved in ${file}, and every command uses it.`,
              `\`${prog} graphs\` lists the graphs you may use. Ask the user before \`${prog} new <name>\`.`,
            ].join("\n"),
          );
        }
        if (poll.status === "denied") {
          await dropPending(dir);
          throw new GraphError("The user denied the login. Ask before trying again.");
        }
        if (poll.status === "expired") break;
        if (poll.status === "slow_down") interval = poll.interval;
        await sleep(interval * 1000);
      }
      await dropPending(dir);
      throw new GraphError(`The login expired. Run \`${prog} login\` again.`);
    },
  },

  guide: {
    usage: "guide [digest]",
    options: {},
    args: [0, 1],
    // The pages an agent needs; they make no request, so they work before a token is set.
    run: async ({ args: [page] }) => {
      if (page === undefined) return GUIDE;
      if (page === "digest") return DIGEST_GUIDE;
      throw new GraphError("The pages are `guide` and `guide digest`.", 2);
    },
  },

  graphs: {
    usage: "graphs [--json]",
    options: JSON_OUT,
    args: [0, 0],
    async run({ api, flags }) {
      const graphs = await api().graphs();
      return render(flags, graphs, () =>
        graphs.length
          ? graphs
              .map(
                (graph) =>
                  `${graph.name}  ${graph.rowCount} ${graph.rowCount === 1 ? "row" : "rows"}${graph.about ? `  ${graph.about}` : ""}`,
              )
              .join("\n")
          : 'No graphs yet. Make one with `new <name> --about "..."`.',
      );
    },
  },

  new: {
    usage: 'new <name> [--about "<one line>"] [--dry-run] [--json]',
    options: { ...JSON_OUT, ...DRY_RUN, about: { type: "string" } },
    args: [1, 1],
    async run({ api, args: [name], flags }) {
      if (!NAME.test(name))
        throw new GraphError("A graph name is letters, digits, . _ - and at most 64 characters.", 2);
      const about = flags.about?.trim();
      if (about !== undefined && (/[\r\n]/.test(about) || about.length > ABOUT_MAX))
        throw new GraphError(`--about is one line of at most ${ABOUT_MAX} characters.`, 2);
      if (flags["dry-run"]) return `Would make graph ${name}${about ? `: ${about}` : ""}`;
      // A token cannot push, so a graph is made by its own route. A graph that exists keeps its rows, and
      // its line too unless --about is given.
      const { created } = await api().putGraph(name, about);
      return render(flags, { name, created }, () =>
        created
          ? `Made graph ${name}`
          : `Graph ${name} already exists, rows kept${about ? "; its line is now the one you gave" : ""}. \`map\` shows what it holds.`,
      );
    },
  },

  map: {
    usage: "map [--group <path> | --kind <kind> | --rows] [--budget n] [--graph g] [--json]",
    options: {
      ...GRAPH,
      ...JSON_OUT,
      group: { type: "string" },
      kind: { type: "string" },
      rows: { type: "boolean" },
      budget: { type: "string" },
    },
    args: [0, 0],
    async run({ api, graph, flags }) {
      const query = pickQuery(flags, ["group", "kind", "budget"]);
      if (flags.budget !== undefined) wholeNumber("budget", flags.budget, 200, 20000);
      if (flags.rows) query.rows = "1";
      const map = await api().graphMap(graph(), query);
      return render(flags, map, () => renderMap(map));
    },
  },

  table: {
    usage:
      'table <name> [--kind <kind>] [--group <path>] [--columns a,b] [--match "words"] [--budget n] [--graph g] [--json]',
    options: {
      ...GRAPH,
      ...JSON_OUT,
      kind: { type: "string" },
      group: { type: "string" },
      columns: { type: "string" },
      match: { type: "string" },
      budget: { type: "string" },
    },
    args: [1, 1],
    async run({ api, graph, args: [name], flags }) {
      if (flags.budget !== undefined) wholeNumber("budget", flags.budget, 200, 20000);
      const list = await api().tableList(graph(), {
        table: name,
        ...pickQuery(flags, ["kind", "group", "columns", "match", "budget"]),
      });
      return render(flags, list, () => renderTableList(list));
    },
  },

  search: {
    usage:
      'search "<question>" [--in <table>] [--kind <kind>] [--group <path>] [--limit 1-25] [--budget 200-20000] [--exact] [--include-rejected] [--graph g] [--json]',
    options: {
      ...GRAPH,
      ...JSON_OUT,
      limit: { type: "string" },
      budget: { type: "string" },
      exact: { type: "boolean" },
      "include-rejected": { type: "boolean" },
      in: { type: "string" },
      kind: { type: "string" },
      group: { type: "string" },
    },
    args: [1, 1],
    async run({ api, graph, args: [question], flags, prog }) {
      if (question.trim().length < 2) throw new GraphError("Search needs at least 2 characters.", 2);
      const budget =
        flags.budget === undefined ? DEFAULT_SEARCH_BUDGET : wholeNumber("budget", flags.budget, 200, 20000);
      const query: Record<string, string> = { q: question, budget: String(budget) };
      if (flags.limit !== undefined) query.limit = String(wholeNumber("limit", flags.limit, 1, 25));
      if (flags.exact) query.exact = "1";
      Object.assign(query, pickQuery(flags, ["in", "kind", "group"]));
      const all = await api().searchPassages(graph(), query);
      // Sources a person rejected are left out unless asked for (the service already ranks them last).
      const hidden = flags["include-rejected"]
        ? 0
        : all.hits.filter((hit) => hit.review === "rejected").length;
      const found = hidden ? { ...all, hits: all.hits.filter((hit) => hit.review !== "rejected") } : all;
      return render(flags, found, () => {
        // With a filter, say what it hid so the agent can drop it.
        const outside = [
          ...(found.elsewhere
            ? [`${found.elsewhere} more outside this filter: search again without --in, --kind or --group.`]
            : []),
          ...(hidden
            ? [
                `${hidden} ${hidden === 1 ? "hit" : "hits"} from sources a person rejected left out: add --include-rejected to see them.`,
              ]
            : []),
        ];
        if (!found.hits.length)
          return [
            "No passages match. Try other words, or `map` to see what the graph holds.",
            ...outside,
          ].join("\n");
        const linked = found.linked.map(
          (row) => `  ${row.row}  ${row.title}  (${row.relation}, from ${row.via})  ${row.url}`,
        );
        return [
          found.hits.map((hit, index) => renderHit(hit, index + 1, prog)).join("\n\n"),
          ...(linked.length ? ["", "One step away:", ...linked] : []),
          ...(outside.length ? ["", ...outside] : []),
        ].join("\n");
      });
    },
  },

  read: {
    usage:
      "read <row> [--part n | --part a-b | --table <name> | --entry <table>/<name>] [--graph g] [--json]",
    options: {
      ...GRAPH,
      ...JSON_OUT,
      part: { type: "string" },
      table: { type: "string" },
      entry: { type: "string" },
    },
    args: [1, 1],
    async run({ api, graph, args: [id], flags }) {
      if ([flags.part, flags.table, flags.entry].filter((flag) => flag !== undefined).length > 1)
        throw new GraphError("Use one of --part, --table and --entry.", 2);
      if (flags.table !== undefined || flags.entry !== undefined) {
        const read = await api().readTable(
          graph(),
          id,
          flags.entry === undefined ? { table: flags.table as string } : { entry: flags.entry },
        );
        return render(flags, read, () => renderTable(read));
      }
      if (flags.part !== undefined) {
        if (!/^\d+(-\d+)?$/.test(flags.part))
          throw new GraphError("--part is a part number like 3, or a range like 3-5.", 2);
        const part = await api().readPart(graph(), id, flags.part);
        return render(flags, part, () => renderPart(part));
      }
      const row = await api().readRow(graph(), id);
      // A one-part row has nothing to choose from, so its text comes with it (else "read every row" shows none).
      const only = row.parts.length === 1 ? await api().readPart(graph(), id, "1") : undefined;
      return render(flags, row, () => [renderRow(row), only && `\n${only.text}`].filter(Boolean).join("\n"));
    },
  },

  digest: {
    usage:
      "digest <row> --file <path|-> [--dry-run] [--graph g] [--json]  (an empty file removes the digest)\n" +
      "digest --missing [--graph g] [--json]  (the rows that need a digest)",
    options: { ...GRAPH, ...JSON_OUT, ...DRY_RUN, file: { type: "string" }, missing: { type: "boolean" } },
    args: [0, 1],
    async run({ api, graph, args: [id], flags, cwd, stdin, prog }) {
      if (flags.missing) {
        if (id !== undefined || flags.file) throw new GraphError("--missing takes no row and no --file.", 2);
        const work = await api().digestWork(graph());
        return render(flags, work, () =>
          work.rows.length
            ? [
                `${work.rows.length} ${work.rows.length === 1 ? "row needs" : "rows need"} a digest:`,
                ...work.rows.map((row) => `  ${row.row}  ${row.state}  ~${row.tokens} tokens  ${row.title}`),
                `Read a row, write its digest, then: ${prog} digest <row> --file digest.md   (${prog} guide digest says how)`,
              ].join("\n")
            : "Every row has a current digest.",
        );
      }
      if (id === undefined)
        throw new GraphError("Give a row, or --missing for the rows that need a digest.", 2);
      if (!flags.file)
        throw new GraphError("Give the digest with --file <path>, or --file - to read standard input.", 2);
      const text =
        flags.file === "-"
          ? await stdin()
          : await readFile(resolve(cwd, flags.file), "utf8").catch((error) => {
              throw new GraphError(`Cannot read ${flags.file}: ${error.message}`, 2);
            });
      if (text.length > MAX_DIGEST)
        throw new GraphError(
          `A digest is at most ${MAX_DIGEST} characters; this one is ${text.length}. Keep the kind's own table and the headline results, and drop the least important rows.`,
          2,
        );
      if (flags["dry-run"]) return `Would write a digest of ${text.length} characters to ${id}`;
      const result = await api().editRow(graph(), id, { digest: text });
      const problems = result.digest?.problems ?? [];
      return render(flags, result, () =>
        [
          text.trim() ? `Digest saved on ${id}.` : `Digest removed from ${id}.`,
          ...(problems.length
            ? ["Fix these, then run the command again:", ...problems.map((problem) => `  ${problem}`)]
            : []),
          ...(result.placement ? ["", renderPlacement(result.placement, id, prog)] : []),
        ].join("\n"),
      );
    },
  },

  set: {
    usage:
      'set <row> [--summary "..."] [--title "..."] [--group path] [--relate +id,-id] [--dry-run] [--graph g] [--json]\n' +
      "  (write a removal with `=`, as in --relate=-id)",
    options: {
      ...GRAPH,
      ...JSON_OUT,
      ...DRY_RUN,
      summary: { type: "string" },
      title: { type: "string" },
      group: { type: "string" },
      relate: { type: "string", multiple: true },
    },
    args: [1, 1],
    async run({ api, graph, args: [id], flags, prog }) {
      const changes = asList(flags.relate) ?? [];
      if (flags.group === "") throw new GraphError("--group needs a path such as tasks/design.", 2);
      if (flags.title === undefined && flags.summary === undefined && !flags.group && !changes.length)
        throw new GraphError("Nothing to change.", 2);
      if (flags["dry-run"])
        return `Would set ${id}: ${JSON.stringify({ title: flags.title, summary: flags.summary, group: flags.group, relate: changes.length ? changes : undefined })}`;
      // Lists replace the whole list on the server, so group and relate start from what the row has now.
      const row = flags.group || changes.length ? await api().readRow(graph(), id) : undefined;
      const edit: RowEdit = {
        ...(flags.title !== undefined && { title: flags.title }),
        ...(flags.summary !== undefined && { summary: flags.summary }),
        // The first tag is the row's place in the tree.
        ...(flags.group && row && { tags: [flags.group, ...row.tags.filter((tag) => tag !== flags.group)] }),
        ...(changes.length &&
          row && {
            related: editList(
              row.related.map((other) => other.row),
              changes,
            ),
          }),
      };
      const result = await api().editRow(graph(), id, edit);
      return render(flags, result, () =>
        [
          `Set ${id}: ${Object.keys(edit)
            .map((field) => (field === "tags" ? "group" : field))
            .join(", ")}`,
          // A row someone else added is theirs to place: the group is only a proposal.
          ...(result.suggested.length
            ? [`Suggested group ${result.suggested[0]}: its owner places the row.`]
            : []),
          ...(result.placement ? ["", renderPlacement(result.placement, id, prog)] : []),
        ].join("\n"),
      );
    },
  },

  add: {
    usage:
      "add <file|folder|link>... [--group path] [--title s] [--dry-run] [--graph g] [--json]\n" +
      "  (one row per file, known by its path, so adding again changes nothing)",
    options: { ...GRAPH, ...JSON_OUT, ...DRY_RUN, group: { type: "string" }, title: { type: "string" } },
    args: [1, Infinity],
    async run({ api, graph, args, cwd, flags }) {
      const links = args.filter((arg) => /^https?:\/\//i.test(arg));
      const uploads = new Map<string, Upload>();
      const skipped: Skipped[] = [];
      for (const target of args.filter((arg) => !links.includes(arg))) {
        const found = await collectFiles(target, cwd, flags.group);
        for (const file of found.files) uploads.set(file.path, file);
        skipped.push(...found.skipped);
      }
      if (flags.title && links.length + uploads.size > 1)
        throw new GraphError("--title names one link or file.", 2);
      const skippedNote = skipped.length
        ? `skipped ${skipped.length}: ${skipped
            .slice(0, 5)
            .map((entry) => `${entry.path} (${entry.why})`)
            .join(", ")}${skipped.length > 5 ? ", ..." : ""}`
        : "";
      // List the graph's originals once: a file whose hash matches is already there, so it is not sent again.
      const stored = new Map(
        (uploads.size ? (await api().listFiles(graph())).files : []).map((file) => [file.path, file]),
      );
      const unchanged = new Map<string, string>(); // path -> row id
      for (const file of uploads.values()) {
        const row = stored.get(file.path);
        const hash =
          row &&
          createHash("sha256")
            .update(await readFile(file.abs))
            .digest("hex");
        if (row && hash === row.sha256) unchanged.set(file.path, row.row);
      }
      const toSend = [...uploads.values()].filter((file) => !unchanged.has(file.path));
      if (flags["dry-run"])
        return [
          ...links.map((link) => `would add link ${link}`),
          ...toSend.map((file) => `would upload ${file.path}${file.group ? `  [${file.group}]` : ""}`),
          `${links.length + toSend.length} to add or update, ${unchanged.size} unchanged${skippedNote ? `, ${skippedNote}` : ""}`,
        ].join("\n");

      const results: {
        path: string;
        id?: string;
        status: "added" | "updated" | "same" | "failed";
        error?: string;
      }[] = [];
      const ids = new Map<string, string>();
      const texts = new Map<string, string>();
      for (const link of links) {
        const { id, created } = await api().addLink(graph(), {
          title: flags.title ?? link,
          link,
          ...(flags.group && { tags: [flags.group] }),
        });
        results.push({ path: link, id, status: created ? "added" : "same" });
      }
      for (const file of uploads.values()) {
        const bytes = new Uint8Array(await readFile(file.abs));
        const known = unchanged.get(file.path);
        if (known) {
          ids.set(file.path, known);
          if (/\.(md|markdown)$/i.test(file.path)) texts.set(file.path, Buffer.from(bytes).toString("utf8"));
          results.push({ path: file.path, id: known, status: "same" });
          continue;
        }
        try {
          const done = await api().putFile(graph(), {
            path: file.path,
            type: contentType(file.path),
            bytes,
            group: file.group,
            ...(flags.title && { title: flags.title }),
          });
          ids.set(file.path, done.id);
          if (/\.(md|markdown)$/i.test(file.path)) texts.set(file.path, Buffer.from(bytes).toString("utf8"));
          results.push({
            path: file.path,
            id: done.id,
            status: done.created ? "added" : done.changed ? "updated" : "same",
          });
        } catch (error) {
          // A refused token or a missing graph fails every file alike, so stop. Anything else is one file's trouble.
          if (error instanceof ApiError && [401, 403, 404].includes(error.status)) throw error;
          results.push({
            path: file.path,
            status: "failed",
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }

      // A link from one added file to another is a `related` link. A list replaces on the server, so merge.
      let related = 0;
      const uploaded = new Set(ids.keys());
      for (const [from, text] of texts) {
        const wanted = linkedPaths(from, text, uploaded).map((target) => ids.get(target) as string);
        if (!wanted.length) continue;
        const row = await api().readRow(graph(), ids.get(from) as string);
        const have = row.related.map((other) => other.row);
        const next = [...new Set([...have, ...wanted])];
        if (next.length === have.length) continue;
        await api().editRow(graph(), row.id, { related: next });
        related += next.length - have.length;
      }

      const count = (status: string) => results.filter((result) => result.status === status).length;
      const failed = results.filter((result) => result.status === "failed");
      const lines = [
        // Only what changed is listed: a run that changes nothing is one line.
        ...results
          .filter((result) => result.status !== "same")
          .map(
            (result) =>
              `${result.status} ${result.path}${result.id ? ` -> ${result.id}` : ""}${result.error ? `: ${result.error}` : ""}`,
          ),
        `${results.length} ${results.length === 1 ? "item" : "items"}: ${count("added")} added, ${count("updated")} updated, ${count("same")} unchanged${failed.length ? `, ${failed.length} failed` : ""}${related ? `, ${related} related links` : ""}${skippedNote ? `, ${skippedNote}` : ""}`,
      ];
      if (failed.length)
        throw new GraphError(`${lines.join("\n")}\nRun the command again to retry the failed ones.`);
      return render(flags, { results, related, skipped }, () => lines.join("\n"));
    },
  },

  group: {
    usage:
      'group <path> --about "<one line>" [--dry-run] [--graph g] [--json]  (an empty --about removes the line)',
    options: { ...GRAPH, ...JSON_OUT, ...DRY_RUN, about: { type: "string" } },
    args: [1, 1],
    async run({ api, graph, args: [path], flags }) {
      const about = flags.about?.trim();
      if (about === undefined || /[\r\n]/.test(about) || about.length > ABOUT_MAX)
        throw new GraphError(`--about is one line of at most ${ABOUT_MAX} characters.`, 2);
      if (flags["dry-run"]) return `Would describe group ${path}: ${about}`;
      await api().putGroup(graph(), path, about);
      return render(flags, { path, about }, () =>
        about ? `Group ${path}: ${about}` : `Group ${path}: line removed`,
      );
    },
  },
};

export type ServiceRun = {
  env?: NodeJS.ProcessEnv; // LILAC_API_TOKEN, LILAC_GRAPH and LILAC_SERVER come from here
  fetch: Fetch;
  prog: string; // how the user typed it: `lilac-graph` or `lilac graph`
  cwd: string; // where relative file paths start
  commands?: Record<string, Command>;
  sleep?: (ms: number) => Promise<void>;
  stdin?: () => Promise<string>;
};

/** The first line of help: every verb. */
export const usageOf = (prog: string, commands: Record<string, Command>) =>
  `usage: ${prog} <${Object.keys(commands).join("|")}> [--json]\nEach verb: ${prog} <verb> --help`;

/** Run one verb. The output goes to stdout on code 0, to stderr otherwise. It never holds the token. */
export async function runServiceCommand(
  argv: string[],
  {
    env = process.env,
    fetch,
    prog,
    cwd,
    commands = COMMANDS,
    sleep = (ms) => new Promise((done) => setTimeout(done, ms)),
    stdin = async () => {
      let text = "";
      for await (const chunk of process.stdin) text += chunk;
      return text;
    },
  }: ServiceRun,
): Promise<{ code: number; output: string }> {
  const [name, ...rest] = argv;
  if (!name || name === "--help" || name === "-h" || name === "help")
    return { code: name ? 0 : 2, output: usageOf(prog, commands) };
  const command = commands[name];
  if (!command) return { code: 2, output: `Unknown command ${name}.\n${usageOf(prog, commands)}` };
  const usage = `usage: ${prog} ${command.usage}`;
  let token = env.LILAC_API_TOKEN?.trim();
  let server = DEFAULT_SERVER;
  const dir = configDir(env);
  try {
    if (rest.includes("--help") || rest.includes("-h")) return { code: 0, output: usage };
    const { values, positionals } = parseArgs({
      args: rest,
      options: { ...command.options },
      allowPositionals: true,
    });
    const [min, max] = command.args;
    if (positionals.length < min || positionals.length > max) throw new GraphError("", 2);
    const flags = values as Flags;
    server = normalizeServer(env.LILAC_SERVER || DEFAULT_SERVER);
    // The environment wins; else the key `login` saved for this server.
    if (!token && name !== "login" && name !== "guide") token = (await readSavedToken(dir, server))?.token;
    const call: Call = {
      server,
      configDir: dir,
      sleep,
      stdin,
      anonymous: () => controlPlane({ server, fetch }),
      cwd,
      prog,
      args: positionals,
      flags,
      graph() {
        const graph = flags.graph ?? env.LILAC_GRAPH;
        if (!graph)
          throw new GraphError(
            `Name the graph: --graph <name>, or export LILAC_GRAPH. \`${prog} graphs\` lists them.`,
            2,
          );
        return graph;
      },
      api() {
        if (!token)
          throw new GraphError(
            `No key yet. Run \`${prog} login\`: it prints a link for the user to approve. (Or export LILAC_API_TOKEN.)`,
          );
        return controlPlane({ server, token, fetch });
      },
    };
    const output = await command.run(call).catch((error) => {
      if (error instanceof GraphError) throw error;
      return explain(error, prog, server);
    });
    const secret = token;
    return { code: 0, output: secret ? output.replaceAll(secret, "***") : output };
  } catch (error) {
    const parseFailure = error instanceof Error && error.name === "TypeError" && "code" in error;
    const message = error instanceof Error ? error.message : String(error);
    const scrub = (text: string) => (token ? text.replaceAll(token, "***") : text);
    if (error instanceof GraphError && error.code !== 2) return { code: error.code, output: scrub(message) };
    if (error instanceof GraphError || parseFailure)
      return { code: 2, output: scrub(`${message ? `${message}\n` : ""}${usage}`) };
    return { code: 1, output: scrub(message) };
  }
}
