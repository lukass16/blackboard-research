import { createHash } from "node:crypto";
import { readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { text as readText } from "node:stream/consumers";
import { parseArgs } from "node:util";
import { mergeMarks, readAnnotationItems, readMeta, writeAnnotations } from "@lilac/artefact-viewer";
import { MAX_GRAPH_ARTEFACT_BYTES } from "../artefacts/format.js";
import { Http } from "../literature/http.js";
import { signedIn } from "../remote/commands.js";
import { nodeFetch } from "../remote/net.js";
import { buildGraph, groupBy } from "./build.js";
import { cacheRefs, linkItem, type Run } from "./link.js";
import { fetchMetadata, type Services } from "./metadata.js";
import { DEFAULT_BUDGET, queryGraph } from "./query.js";
import { runServiceCommand, COMMANDS as SERVICE_COMMANDS } from "./service/commands.js";
import {
  ARTEFACTS_DIR,
  GRAPHS_DIR,
  type Graph,
  GraphError,
  type ItemPatch,
  ignoreGraphsDir,
  initGraph,
  openGraph,
  resolveGraph,
} from "./store.js";
import { cloneGraph, pdfOfRow, pullGraph, pushGraph } from "./sync.js";
import { type Item, type ItemDraft, LISTS, type List } from "./types.js";

/**
 * `lilac graph <command>`. A table from command name to usage, flags, and what it does, so a later
 * phase adds one entry. Commands return text; `runGraphCommand` turns that, or a `GraphError`, into
 * an exit code: 0 success, 1 error, 2 bad usage, 3 ambiguous id, 4 not found.
 */

/** Every flag any command takes. Each command declares which of these it accepts. */
type Flags = {
  graph?: string;
  dir?: string;
  json?: boolean | string; // a switch on read commands; `upsert --json` takes a file
  list?: string;
  tag?: string[]; // repeatable, and each may be a comma list
  unread?: boolean;
  read?: boolean;
  entity?: string[]; // repeatable, and each may be a comma list
  interface?: string[]; // repeatable, and each may be a comma list
  cite?: string[]; // repeatable, and each may be a comma list
  relate?: string[]; // repeatable, and each may be a comma list
  note?: string;
  overview?: string;
  abstract?: string;
  digest?: string;
  title?: string;
  from?: string;
  backlog?: boolean;
  meta?: string[]; // repeatable: `k=v` sets, `-k` removes
  reason?: string; // tag suggest: the evidence for the cluster
  as?: string; // tag confirm: the name to confirm it under
  force?: boolean;
  "no-link"?: boolean; // add and upsert: skip the citation scan
  all?: boolean;
  out?: string;
  budget?: string; // query: tokens of output, a number as typed
  "include-rejected"?: boolean; // query: also rank rows a person rejected
  server?: string; // clone, pull and push: the control plane, when not the saved one
};

type Call = {
  project: string;
  services: Services; // the network door, for the commands that fetch
  env: NodeJS.ProcessEnv; // where sync finds the server and the token
  args: string[]; // positional arguments
  flags: Flags;
  openGraph: () => Promise<Graph>; // the graph picked by --graph, or found from the project
};

type Command = {
  usage: string;
  options: Record<string, { type: "string" | "boolean"; multiple?: boolean; short?: string }>;
  args: [min: number, max: number];
  run: (call: Call) => Promise<string>;
};

const GRAPH = { graph: { type: "string" } } as const;
const REPEAT = { type: "string", multiple: true } as const;
const SERVER = { server: { type: "string" } } as const;
const JSON_OUT = { json: { type: "boolean" } } as const;

/** Print JSON, or the text a person reads. */
const render = (flags: Flags, value: unknown, text: () => string) =>
  flags.json ? JSON.stringify(value, null, 2) : text();

/** Rows as a table, newest first: read mark, id, date, title, tags. */
function table(items: Item[]): string {
  const rows = [...items].sort(
    (a, b) => (b.published ?? b.added).localeCompare(a.published ?? a.added) || a.id.localeCompare(b.id),
  );
  const width = Math.max(0, ...rows.map((item) => item.id.length));
  return rows
    .map((item) => {
      // Confirmed tags as #tag; an agent's suggestions as ?tag.
      const marks = [...item.tags.map((tag) => `#${tag}`), ...item.suggested_tags.map((tag) => `?${tag}`)];
      const date = item.published ?? item.added;
      return `${item.read ? "[x]" : "[ ]"} ${item.id.padEnd(width)}  ${date}  ${item.title}${marks.length ? `  ${marks.join(" ")}` : ""}`;
    })
    .join("\n");
}

/** One row, every filled column. */
export function describe(item: Item): string {
  const fields: [string, string | string[] | undefined][] = [
    ["id", `${item.id} (${item.list})`],
    ["kind", item.kind],
    ["links", item.links],
    ["added", item.added],
    ["published", item.published],
    ["read", String(item.read)],
    ["tags", item.tags],
    ["suggested_tags", item.suggested_tags],
    ["entities", item.entities],
    ["interfaces", item.interfaces],
    ["cites", item.cites],
    ["related", item.related],
    ["authors", item.authors],
    ["meta", Object.entries(item.meta ?? {}).map(([key, value]) => `${key}=${[value].flat().join("|")}`)],
    ["from", item.from],
    ["linked", item.linked],
    ["review", item.review],
    ["human_edited", item.human_edited],
    ["artefact", item.artefact],
  ];
  const lines = fields
    .filter(([, value]) => value?.length)
    .map(([key, value]) => `${key}: ${Array.isArray(value) ? value.join(", ") : value}`);
  // What the user marked in the row's artefact: each quote, then the comment they wrote on it.
  const marked = item.highlights?.map(
    ({ quote, comment }) => `"${quote.replace(/\s+/g, " ")}"${comment ? ` -- ${comment}` : ""}`,
  );
  const sections = [
    item.note,
    item.human_note && `## Human note (authoritative)\n${item.human_note}`,
    item.abstract && `## Abstract\n${item.abstract}`,
    item.overview &&
      `## Overview (${item.human_edited?.includes("summary") ? "rewritten by a person" : "AI-generated"})\n${item.overview}`,
    item.digest &&
      `## Digest${item.human_edited?.includes("digest") ? " (rewritten by a person)" : ""}\n${item.digest}`,
    marked?.length && `## Highlights (${marked.length})\n${marked.join("\n")}`,
  ].filter(Boolean);
  return [item.title, ...lines, ...sections.flatMap((section) => ["", section])].join("\n");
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

/** Apply `k=v` (set) and `-k` (remove) to a row's meta. */
function editMeta(current: Item["meta"], changes: string[]): NonNullable<Item["meta"]> {
  const next = { ...current };
  for (const change of changes) {
    if (change.startsWith("-")) delete next[change.slice(1)];
    else {
      const [key, ...value] = change.split("=");
      if (!key || value.length === 0) throw new GraphError(`--meta takes k=v or -k, not ${change}.`, 2);
      next[key] = value.join("=");
    }
  }
  return next;
}

/** Repeated flags and comma lists both mean a list: `--tag a --tag b` is `--tag a,b`. */
const asList = (value: string[] | undefined) => value?.flatMap((entry) => entry.split(",")).filter(Boolean);

/**
 * Link rows just added to the graph: write their `cites` (the same scan as `link`), and say what an agent
 * still has to fill, since entities and related are judgments the CLI cannot make. Backlog rows wait for promote.
 */
async function linkAdded(graph: Graph, ids: string[], services: Services, lines: string[]) {
  const run: Run = { ...services };
  for (const id of ids) {
    const row = graph.resolve(id);
    if (row.list !== "items") continue;
    const link = await linkItem(graph, row, run);
    lines.push(`  cites ${link?.edges.filter((edge) => edge.from === id).length ?? 0}`);
    for (const [finder, reason] of Object.entries(link?.skipped ?? {}))
      lines.push(`  skipped ${finder}: ${reason}`);
    const missing = [row.entities.length ? "" : "entities", row.related.length ? "" : "related"].filter(
      Boolean,
    );
    if (missing.length)
      lines.push(
        `  missing ${missing.join(", ")}: lilac graph set ${id} --entity A,B --relate <id>, then push`,
      );
  }
}

/** Check one JSON object from `upsert` and turn it into a draft. */
function toDraft(raw: unknown, index: number): ItemDraft {
  const bad = (what: string) => new GraphError(`upsert row ${index}: ${what}`, 2);
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw bad("expected an object");
  const row = raw as Record<string, unknown>;
  const draft: Record<string, unknown> = {};
  const strings = [
    "title",
    "kind",
    "added",
    "published",
    "from",
    "linked",
    "note",
    "body",
    "overview",
    "abstract",
  ];
  const stringLists = [
    "links",
    "tags",
    "suggested_tags",
    "entities",
    "interfaces",
    "cites",
    "related",
    "authors",
  ];
  for (const key of strings) {
    if (row[key] === undefined) continue;
    if (typeof row[key] !== "string") throw bad(`${key} must be a string`);
    draft[key] = row[key];
  }
  for (const key of stringLists) {
    if (row[key] === undefined) continue;
    if (!Array.isArray(row[key]) || row[key].some((entry) => typeof entry !== "string"))
      throw bad(`${key} must be a list of strings`);
    draft[key] = row[key];
  }
  if (row.meta !== undefined) {
    const entries = typeof row.meta === "object" && row.meta !== null ? Object.values(row.meta) : [undefined];
    const valid = (value: unknown) =>
      typeof value === "string" ||
      typeof value === "number" ||
      (Array.isArray(value) && value.every((entry) => typeof entry === "string"));
    if (Array.isArray(row.meta) || !entries.every(valid))
      throw bad("meta must be an object of strings, numbers, or lists of strings");
    draft.meta = row.meta;
  }
  if (row.read !== undefined) {
    if (typeof row.read !== "boolean") throw bad("read must be true or false");
    draft.read = row.read;
  }
  if (row.list !== undefined) {
    if (!LISTS.includes(row.list as List)) throw bad(`list must be one of ${LISTS.join(", ")}`);
    draft.list = row.list;
  }
  if (!Array.isArray(draft.links) || draft.links.length === 0) throw bad("links needs at least one link");
  return draft as ItemDraft;
}

/** promote, archive, and restore are the same file move with different destinations. */
const MOVES: Record<string, { to: List; usage: string }> = {
  promote: { to: "items", usage: "promote <id>... [--graph g]" },
  archive: { to: "archive", usage: "archive <id>... [--graph g]" },
  restore: { to: "items", usage: "restore <id>... [--graph g]" },
};

const moveCommands = Object.fromEntries(
  Object.entries(MOVES).map(([name, { to, usage }]): [string, Command] => [
    name,
    {
      usage,
      options: GRAPH,
      args: [1, Infinity],
      async run({ args, services, openGraph }) {
        const graph = await openGraph();
        const lines: string[] = [];
        for (const wanted of args) {
          const from = graph.resolve(wanted);
          if (from.list === to) lines.push(`${from.id} (${to}), already here`);
          else {
            await graph.move(from.id, to);
            lines.push(`${from.id}: ${from.list} -> ${to}`);
            // A row joining the graph is scanned for citations, both ways.
            if (name === "promote") {
              const link = await linkItem(graph, graph.resolve(from.id), { ...services });
              if (link) lines.push(`  cites ${link.edges.filter((edge) => edge.from === from.id).length}`);
              for (const [finder, reason] of Object.entries(link?.skipped ?? {}))
                lines.push(`  skipped ${finder}: ${reason}`);
            }
          }
        }
        return lines.join("\n");
      },
    },
  ]),
);

/**
 * Tags come in two groups. `tags` are the user's. `suggested_tags` are an agent's proposals, and only
 * `confirm` moves one across, so the user decides what the groups are.
 */
const TAG_VERBS: Record<
  string,
  (item: Item, tag: string, name: string) => Pick<ItemPatch, "tags" | "suggested_tags">
> = {
  // A tag the user already holds is not suggested again.
  suggest: (item, tag) => ({
    suggested_tags: item.tags.includes(tag) ? item.suggested_tags : editList(item.suggested_tags, [tag]),
  }),
  // `name` is the tag it is confirmed as: the suggestion's own name, or `--as`.
  confirm: (item, tag, name) => ({
    tags: editList(item.tags, [name]),
    suggested_tags: item.suggested_tags.filter((suggested) => suggested !== tag),
  }),
  dismiss: (item, tag) => ({ suggested_tags: item.suggested_tags.filter((suggested) => suggested !== tag) }),
};

/**
 * The three commands that use the network. They share the signed-in account of `lilac login`, and an
 * error here names how to sign in. The token stays inside the API client and is never printed.
 */
const SYNC_VERBS = {
  pull: pullGraph,
  push: pushGraph,
} as const;

const syncCommands = Object.fromEntries(
  Object.entries(SYNC_VERBS).map(([name, sync]): [string, Command] => [
    name,
    {
      usage: `${name} [--graph g] [--server <url>]`,
      options: { ...GRAPH, ...SERVER },
      args: [0, 0],
      async run({ flags, env, openGraph }) {
        const { server, api } = await signedIn(flags.server ? ["--server", flags.server] : [], env);
        const graph = await openGraph();
        return sync({ dir: graph.dir, name: graph.config.name, server, remote: api });
      },
    },
  ]),
);

/** `entities` and `interfaces`: each name the graph's rows hold, with its row count, so a new row can reuse one. */
const namesCommand = (noun: string, names: (item: Item) => string[]): Command => ({
  usage: `${noun} [--json] [--graph g]`,
  options: { ...GRAPH, ...JSON_OUT },
  args: [0, 0],
  async run({ flags, openGraph }) {
    const items = (await openGraph()).list("items");
    const counted = [...groupBy(items, names).values()]
      .map(({ name, ids }) => ({ name, count: ids.length }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    return render(flags, counted, () => counted.map(({ name, count }) => `${count}  ${name}`).join("\n"));
  },
});

const COMMANDS: Record<string, Command> = {
  init: {
    usage: "init <name> [--dir <path>]",
    options: { dir: { type: "string" } },
    args: [1, 1],
    async run({ project, args, flags }) {
      // By default the working clone lives under `.lilac/graphs/<name>`, which git ignores.
      // `--dir` puts a graph elsewhere, and versioning that copy is up to the user.
      if (!flags.dir) await ignoreGraphsDir(project);
      const dir = path.resolve(project, flags.dir ?? path.join(GRAPHS_DIR, args[0]));
      const shown = path.relative(project, dir) || ".";
      return (await initGraph(dir, args[0])) ? `Created graph ${shown}` : `${shown} is already a graph`;
    },
  },

  add: {
    usage:
      "add <url>... [--backlog] [--tag t] [--entity e] [--interface i] [--relate id] [--no-link] [--note s] [--title s] [--from who] [--graph g]",
    options: {
      ...GRAPH,
      backlog: { type: "boolean" },
      entity: REPEAT,
      interface: REPEAT,
      relate: REPEAT,
      "no-link": { type: "boolean" },
      tag: REPEAT,
      note: { type: "string" },
      title: { type: "string" },
      from: { type: "string" },
    },
    args: [1, Infinity],
    async run({ project, args, flags, services, openGraph }) {
      if (flags.title && args.length > 1) throw new GraphError("--title names one link.", 2);
      const graph = await openGraph();
      const lines: string[] = [];
      for (const link of args) {
        // A path on disk is not a link: a row for it would have no text. Say where files go instead.
        if (await stat(path.resolve(project, link)).catch(() => undefined))
          throw new GraphError(
            `${link} is a file or folder, not a link. To upload files, set LILAC_API_TOKEN and LILAC_GRAPH and run \`lilac graph add ${link}\` again; \`attach\` takes an .html artefact.`,
            2,
          );
        const known = graph.find([link]);
        if (known) {
          lines.push(`${known.id} (${known.list}), already here`);
          continue;
        }
        // Fetch the title, authors, date, abstract, and OpenAlex facts. A failed service is named, never fatal.
        const { fields, refs, skipped } = await fetchMetadata(link, services);
        const { item } = await graph.add({
          links: [link],
          ...fields,
          title: flags.title ?? fields.title,
          entities: asList(flags.entity),
          interfaces: asList(flags.interface),
          related: asList(flags.relate)?.map((id) => graph.resolve(id).id),
          tags: asList(flags.tag),
          note: flags.note,
          from: flags.from ?? "me",
          list: flags.backlog ? "backlog" : "items",
        });
        // The reference list came with the work, so linking this row later needs no request.
        if (refs && typeof item.meta?.openalex === "string") await cacheRefs(graph, item.meta.openalex, refs);
        lines.push(item.id);
        for (const [service, reason] of Object.entries(skipped))
          lines.push(`  skipped ${service}: ${reason}`);
        // Every new paper is linked as it arrives.
        if (!flags["no-link"]) await linkAdded(graph, [item.id], services, lines);
      }
      return lines.join("\n");
    },
  },

  attach: {
    usage: "attach [<id>] <file.html> [--backlog] [--tag t] [--note s] [--from who] [--graph g]",
    options: {
      ...GRAPH,
      backlog: { type: "boolean" },
      tag: REPEAT,
      note: { type: "string" },
      from: { type: "string" },
    },
    args: [1, 2],
    async run({ project, args, flags, openGraph }) {
      // The graph keeps its own copy: the project file keeps changing, and the copy is what gets edited.
      const source = path.resolve(project, args[args.length - 1]);
      if (!/\.html?$/i.test(source)) throw new GraphError("An artefact is an .html file.", 2);
      const info = await stat(source).catch(() => undefined);
      if (!info?.isFile()) throw new GraphError(`No file ${args[args.length - 1]}.`, 4);
      if (info.size > MAX_GRAPH_ARTEFACT_BYTES) throw new GraphError("An artefact is at most 50 MB.", 2);
      const html = await readFile(source, "utf8");
      const graph = await openGraph();

      let id: string;
      if (args.length === 2) id = graph.resolve(args[0]).id;
      else {
        // A new row that is its own artefact: its identity is `lilac:artefact/<id>`, the file's own id if it has one.
        const meta = readMeta(html, path.basename(source, path.extname(source)));
        const link = `lilac:artefact/${meta.id ?? `a-${createHash("sha256").update(html).digest("hex").slice(0, 6)}`}`;
        const { item, created } = await graph.add({
          links: [link],
          kind: "artefact",
          title: meta.title,
          published: meta.published,
          authors: meta.authors,
          tags: asList(flags.tag),
          note: flags.note,
          from: flags.from ?? "me",
          list: flags.backlog ? "backlog" : "items",
        });
        if (!created) return `${item.id} (${item.list}), already here`;
        id = item.id;
      }

      // Marks already on this row's artefact are kept, whichever body replaces it.
      const old = readAnnotationItems((await graph.readArtefact(id)) ?? "");
      const marks = mergeMarks([], old, readAnnotationItems(html));
      const item = await graph.setArtefact(id, writeAnnotations(html, marks));
      return `${item.id}: ${item.artefact} (${item.highlights?.length ?? 0} highlights)`;
    },
  },

  detach: {
    usage: "detach <id> [--graph g]",
    options: GRAPH,
    args: [1, 1],
    async run({ args, openGraph }) {
      const graph = await openGraph();
      const id = graph.resolve(args[0]).id;
      if ((await graph.readArtefact(id)) === undefined) throw new GraphError(`${id} has no artefact.`, 4);
      // Only the file goes. The row, and its PDF in the database, stay; `push` removes the artefact there too.
      await graph.removeArtefact(id);
      return `${id}: removed ${ARTEFACTS_DIR}/${id}.html (\`lilac graph push\` removes it from the database)`;
    },
  },

  list: {
    usage: "list [--list items|backlog|archive] [--tag t] [--unread] [--json] [--graph g]",
    options: {
      ...GRAPH,
      ...JSON_OUT,
      list: { type: "string" },
      tag: REPEAT,
      unread: { type: "boolean" },
    },
    args: [0, 0],
    async run({ flags, openGraph }) {
      const list = (flags.list ?? "items") as List;
      if (!LISTS.includes(list)) throw new GraphError(`--list must be one of ${LISTS.join(", ")}.`, 2);
      const items = (await openGraph())
        .list(list)
        .filter((item) => asList(flags.tag)?.every((tag) => item.tags.includes(tag)) ?? true)
        .filter((item) => !flags.unread || !item.read);
      return render(flags, items, () => table(items));
    },
  },

  show: {
    usage: "show <id|tag|entity> [--json] [--graph g]",
    options: { ...GRAPH, ...JSON_OUT },
    args: [1, 1],
    async run({ args, flags, openGraph }) {
      const graph = await openGraph();
      const wanted = args[0];
      const exact = graph.get(wanted);
      // An id wins; then every row with that tag or entity; then a unique id prefix.
      const named = graph
        .list()
        .filter((item) =>
          [...item.tags, ...item.entities].some((name) => name.toLowerCase() === wanted.toLowerCase()),
        );
      if (!exact && named.length) return render(flags, named, () => table(named));
      const item = exact ?? graph.resolve(wanted);
      return render(flags, item, () => describe(item));
    },
  },

  set: {
    usage:
      "set <id> [--read] [--unread] [--tag +t,-t] [--entity +e,-e] [--interface +i,-i] [--cite +id,-id] [--relate +id,-id] [--meta k=v] [--note s] [--abstract s] [--overview s] [--digest s] [--graph g]\n" +
      "  (write a removal with `=`, as in --tag=-t)",
    options: {
      ...GRAPH,
      read: { type: "boolean" },
      unread: { type: "boolean" },
      tag: REPEAT,
      entity: REPEAT,
      interface: REPEAT,
      cite: REPEAT,
      relate: REPEAT,
      meta: REPEAT,
      note: { type: "string" },
      overview: { type: "string" },
      abstract: { type: "string" },
      digest: { type: "string" },
    },
    args: [1, 1],
    async run({ args, flags, openGraph }) {
      if (flags.read && flags.unread) throw new GraphError("--read and --unread together.", 2);
      const graph = await openGraph();
      const item = graph.resolve(args[0]);
      // Ids named in cite and relate must be rows; a prefix is expanded to the full id.
      const ids = (changes: string[]) =>
        changes.map((change) => {
          const sign = /^[+-]/.exec(change)?.[0] ?? "";
          return sign === "-" ? change : `${sign}${graph.resolve(change.slice(sign.length)).id}`;
        });

      const patch: ItemPatch = {};
      if (flags.read || flags.unread) patch.read = Boolean(flags.read);
      if (flags.tag) {
        patch.tags = editList(item.tags, asList(flags.tag) ?? []);
        // A suggestion the user now holds as a tag is no longer a suggestion.
        patch.suggested_tags = item.suggested_tags.filter((tag) => !patch.tags?.includes(tag));
      }
      if (flags.entity) patch.entities = editList(item.entities, asList(flags.entity) ?? []);
      if (flags.interface) patch.interfaces = editList(item.interfaces, asList(flags.interface) ?? []);
      if (flags.cite) patch.cites = editList(item.cites, ids(asList(flags.cite) ?? []));
      if (flags.relate) patch.related = editList(item.related, ids(asList(flags.relate) ?? []));
      if (flags.meta) patch.meta = editMeta(item.meta, flags.meta);
      if (flags.note !== undefined) patch.note = flags.note;
      if (flags.overview !== undefined) patch.overview = flags.overview;
      if (flags.abstract !== undefined) patch.abstract = flags.abstract;
      if (flags.digest !== undefined) patch.digest = flags.digest;
      if (Object.keys(patch).length === 0) throw new GraphError("Nothing to change.", 2);
      return table([await graph.update(item.id, patch)]);
    },
  },

  tag: {
    usage:
      'tag suggest <tag> <id>... [--reason "<why>"] [--from who] [--force] | tag confirm <tag> [<id>...] [--as <name>] | tag dismiss <tag> [<id>...] [--graph g]',
    options: {
      ...GRAPH,
      reason: { type: "string" },
      from: { type: "string" },
      as: { type: "string" },
      force: { type: "boolean" },
    },
    args: [2, Infinity],
    async run({ args: [verb, tag, ...ids], flags, openGraph }) {
      if (!(verb in TAG_VERBS)) throw new GraphError(`Unknown tag verb ${verb}.`, 2);
      if (verb === "suggest" && ids.length === 0) throw new GraphError("Name the rows to suggest it for.", 2);
      const graph = await openGraph();
      if (verb === "suggest" && graph.config.dismissed.includes(tag) && !flags.force)
        throw new GraphError(`${tag} was dismissed. Pass --force to suggest it again.`);
      // confirm and dismiss without ids act on every row that has the tag suggested.
      const rows = ids.length
        ? ids.map((id) => graph.resolve(id))
        : graph.list().filter((item) => item.suggested_tags.includes(tag));
      if (rows.length === 0) throw new GraphError(`No row suggests ${tag}.`, 4);
      const updated = [];
      for (const item of rows)
        updated.push(await graph.update(item.id, TAG_VERBS[verb](item, tag, flags.as ?? tag)));

      // graph.toml follows the rows: the reason is kept while any row still suggests the tag.
      const stillSuggested = graph.list().some((item) => item.suggested_tags.includes(tag));
      await graph.editConfig((config) => {
        if (verb === "suggest") {
          const known = config.suggested[tag];
          config.suggested[tag] = {
            reason: flags.reason ?? known?.reason ?? "",
            by: flags.from ?? known?.by ?? "agent",
          };
          config.dismissed = config.dismissed.filter((name) => name !== tag);
        } else if (!stillSuggested) delete config.suggested[tag];
        if (verb === "dismiss" && !config.dismissed.includes(tag)) config.dismissed.push(tag);
      });
      return table(updated);
    },
  },

  link: {
    usage: "link [<id>...] [--all] [--force] [--graph g]",
    options: { ...GRAPH, all: { type: "boolean" }, force: { type: "boolean" } },
    args: [0, Infinity],
    async run({ args, flags, services, openGraph }) {
      if (args.length === 0 && !flags.all) throw new GraphError("Name rows, or pass --all.", 2);
      const graph = await openGraph();
      const rows = args.length ? args.map((id) => graph.resolve(id)) : graph.list("items");
      const run: Run = { ...services };
      const lines: string[] = [];
      const found = { "openalex only": 0, "text only": 0, both: 0 };
      const unread: string[] = [];
      let scanned = 0;
      for (const row of rows) {
        // `rows` is a snapshot: take the row as earlier links in this run left it.
        const link = await linkItem(graph, graph.resolve(row.id), run, flags.force);
        if (!link) {
          lines.push(`${row.id}: already linked (--force scans again)`);
          continue;
        }
        scanned++;
        const own = link.edges.filter((edge) => edge.from === row.id);
        const by = (finder: "openalex" | "text") => own.filter((edge) => edge.by.includes(finder)).length;
        lines.push(`${row.id}: cites ${own.length} (openalex ${by("openalex")}, text ${by("text")})`);
        for (const [finder, reason] of Object.entries(link.skipped))
          lines.push(`  skipped ${finder}: ${reason}`);
        for (const edge of link.edges) {
          if (edge.from !== row.id) lines.push(`  ${edge.from} cites ${edge.to}`);
          found[edge.by.length > 1 ? "both" : edge.by[0] === "openalex" ? "openalex only" : "text only"]++;
        }
        if (link.unread && Object.keys(link.skipped).length === 0) unread.push(row.id);
      }
      const total = Object.values(found).reduce((sum, n) => sum + n, 0);
      if (scanned)
        lines.push(
          `${scanned} rows scanned, ${total} edges: ${Object.entries(found)
            .map(([name, n]) => `${name} ${n}`)
            .join(", ")}`,
        );
      if (unread.length) lines.push(`No page text and no OpenAlex record: ${unread.join(", ")}`);
      return lines.join("\n");
    },
  },

  frontier: {
    usage: "frontier [--json] [--graph g]",
    options: { ...GRAPH, ...JSON_OUT },
    args: [0, 0],
    async run({ flags, openGraph }) {
      const graph = await openGraph();
      const { frontier } = buildGraph(graph.config, graph.list());
      return render(flags, frontier, () => table(frontier.map((id) => graph.resolve(id))));
    },
  },

  tags: {
    usage: "tags [--json] [--graph g]",
    options: { ...GRAPH, ...JSON_OUT },
    args: [0, 0],
    async run({ flags, openGraph }) {
      const graph = await openGraph();
      const { tags, suggested } = buildGraph(graph.config, graph.list());
      const line = (mark: string, name: string, count: number, text: string) =>
        `${mark}${name}  ${count} ${count === 1 ? "row" : "rows"}${text ? `  ${text}` : ""}`;
      return render(flags, { tags, suggested }, () =>
        [
          ...tags.map((tag) => line("#", tag.name, tag.count, tag.about)),
          ...(suggested.length ? [...(tags.length ? [""] : []), "Suggested:"] : []),
          ...suggested.map((tag) => line("?", tag.name, tag.count, tag.reason)),
        ].join("\n"),
      );
    },
  },

  entities: namesCommand("entities", (item) => item.entities),
  interfaces: namesCommand("interfaces", (item) => item.interfaces),

  query: {
    usage: `query "<question>" [--budget n] [--tag t] [--include-rejected] [--json] [--graph g]`,
    options: {
      ...GRAPH,
      ...JSON_OUT,
      budget: { type: "string" },
      tag: REPEAT,
      "include-rejected": { type: "boolean" },
    },
    args: [1, 1],
    async run({ project, args, flags, openGraph }) {
      const budget = flags.budget === undefined ? DEFAULT_BUDGET : Number(flags.budget);
      if (!Number.isInteger(budget) || budget < 1) throw new GraphError("--budget is a number of tokens.", 2);
      const graph = await openGraph();
      // Rows name their files relative to the project, so an agent can open one directly.
      const hits = queryGraph(graph.config, graph.list(), args[0], {
        budget,
        tags: asList(flags.tag),
        includeRejected: flags["include-rejected"],
        dir: path.relative(project, graph.dir) || ".",
      });
      return render(flags, hits, () =>
        hits.length ? hits.map((hit) => hit.text).join("\n\n") : "No rows match.",
      );
    },
  },

  export: {
    usage: "export [--json] [-o <file>] [--graph g]",
    options: { ...GRAPH, ...JSON_OUT, out: { type: "string", short: "o" } },
    args: [0, 0],
    async run({ project, flags, openGraph }) {
      const graph = await openGraph();
      const text = JSON.stringify(buildGraph(graph.config, graph.list()), null, 2);
      if (!flags.out) return text;
      const file = path.resolve(project, flags.out);
      await writeFile(file, `${text}\n`);
      return `Wrote ${path.relative(project, file)}`;
    },
  },

  ...moveCommands,

  clone: {
    usage: "clone <name> [--dir <path>] [--server <url>]",
    options: { dir: { type: "string" }, ...SERVER },
    args: [1, 1],
    async run({ project, env, args, flags }) {
      const { server, api } = await signedIn(flags.server ? ["--server", flags.server] : [], env);
      // Like `init`: the default clone lives under `.lilac/graphs/`, which git ignores.
      if (!flags.dir) await ignoreGraphsDir(project);
      const dir = path.resolve(project, flags.dir ?? path.join(GRAPHS_DIR, args[0]));
      return cloneGraph({ dir, name: args[0], server, remote: api });
    },
  },

  ...syncCommands,

  pdf: {
    usage: "pdf <id> [<file.pdf>] [--graph g] [--server <url>]",
    options: { ...GRAPH, ...SERVER },
    args: [1, 2],
    async run({ project, args, flags, env, openGraph }) {
      const { server, api } = await signedIn(flags.server ? ["--server", flags.server] : [], env);
      const graph = await openGraph();
      // Without a file this downloads the row's PDF if the database has a newer one. With a file it uploads it.
      const upload = args[1] && (await readFile(path.resolve(project, args[1])).catch(() => undefined));
      if (args[1] && !upload) throw new GraphError(`No file ${args[1]}.`, 4);
      const target = { dir: graph.dir, name: graph.config.name, server, remote: api };
      return path.relative(project, await pdfOfRow(target, graph.resolve(args[0]).id, upload || undefined));
    },
  },

  upsert: {
    usage: "upsert --json <file|-> [--no-link] [--graph g]",
    options: { ...GRAPH, json: { type: "string" }, "no-link": { type: "boolean" } },
    args: [0, 0],
    async run({ flags, services, openGraph }) {
      const source = flags.json;
      if (typeof source !== "string") throw new GraphError("", 2);
      const input = source === "-" ? await readText(process.stdin) : await readFile(source, "utf8");
      let parsed: unknown;
      try {
        parsed = JSON.parse(input);
      } catch (error) {
        throw new GraphError(`${source}: ${error instanceof Error ? error.message : error}`, 2);
      }
      const drafts = (Array.isArray(parsed) ? parsed : [parsed]).map(toDraft);
      const graph = await openGraph();
      let added = 0;
      const lines: string[] = [];
      for (const draft of drafts) {
        const { item, created } = await graph.upsert(draft);
        if (created) added++;
        // New rows are linked; an updated row was linked when it was added (`link --force` rescans).
        if (created && !flags["no-link"]) {
          lines.push(item.id);
          await linkAdded(graph, [item.id], services, lines);
        }
      }
      return [...lines, `${added} added, ${drafts.length - added} updated`].join("\n");
    },
  },
};

/** The service's words for what a clone already does, so one guide works with or without a token. */
const ALIASES: Record<string, string> = { map: "tags", search: "query", read: "show" };

export const GRAPH_USAGE = `lilac graph <${Object.keys(COMMANDS).join("|")}> [--graph <dir|name>] [--json]`;

/** Run one `lilac graph` command. The output goes to stdout on code 0, to stderr otherwise. */
export async function runGraphCommand(
  argv: string[],
  project: string,
  // The user ran this on links they chose, so any host may be fetched. The sandbox's network policy still applies around the shell.
  services: Services = { http: new Http(), gate: () => true, project },
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ code: number; output: string }> {
  const [name, ...rest] = argv;
  // With an API token the service verbs go straight to the platform, and no clone is involved. Without
  // one, `map`, `search` and `read` run on the clone, and a verb only the platform has says to set the token.
  if (name && name in SERVICE_COMMANDS && (env.LILAC_API_TOKEN || !(name in ALIASES || name in COMMANDS)))
    return runServiceCommand(argv, { env, fetch: nodeFetch, prog: "lilac graph", cwd: project });
  const command = COMMANDS[ALIASES[name ?? ""] ?? name ?? ""];
  if (!command) return { code: 2, output: `usage: ${GRAPH_USAGE}` };
  const usage = `usage: lilac graph ${command.usage}`;
  try {
    const { values, positionals } = parseArgs({
      args: rest,
      options: { ...command.options },
      allowPositionals: true,
    });
    const [min, max] = command.args;
    if (positionals.length < min || positionals.length > max) throw new GraphError("", 2);
    const flags = values as Flags;
    const output = await command.run({
      project,
      services,
      env,
      args: positionals,
      flags,
      openGraph: async () => openGraph(await resolveGraph(project, flags.graph)),
    });
    return { code: 0, output };
  } catch (error) {
    // parseArgs rejects an unknown flag or a flag with no value.
    const parseFailure = error instanceof Error && error.name === "TypeError" && "code" in error;
    if (error instanceof GraphError && error.code !== 2) return { code: error.code, output: error.message };
    if (error instanceof GraphError || parseFailure) {
      const reason = error instanceof Error ? error.message : "";
      return { code: 2, output: `${reason ? `${reason}\n` : ""}${usage}` };
    }
    return { code: 1, output: error instanceof Error ? error.message : String(error) };
  }
}
