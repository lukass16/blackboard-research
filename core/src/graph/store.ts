import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { readAnnotations } from "@lilac/artefact-viewer";
import { parse as parseToml, stringify as stringifyToml } from "smol-toml";
import { Document, isSeq, parseDocument, parse as parseYaml } from "yaml";
import { splitFrontmatter } from "../frontmatter.js";
import { slug } from "../research/records.js";
import { GraphError } from "./error.js";
import { canonicalRef, kindOf } from "./refs.js";
import { type GraphConfig, type Highlight, type Item, type ItemDraft, LISTS, type List } from "./types.js";

export { GraphError };

/**
 * A graph is a folder of Markdown rows, one file per row, in three list folders (`items/`, `backlog/`,
 * `archive/`). This module is the only reader and writer of that folder. Nothing is stored beside the rows:
 * a row's list is its folder, and moving a row is a file rename.
 */

export const GRAPH_FILE = "graph.toml";

/** A row's own artefact (one HTML file, marks inside) lives at `artefacts/<id>.html`, next to `items/`. */
export const ARTEFACTS_DIR = "artefacts";

/** The shared graph every agent may read: the project's papers and the home of `add_source`. */
export const LIBRARY = "library";

/** Where a project keeps its working clones of graphs, Git ignores it. */
export const GRAPHS_DIR = ".lilac/graphs";

// Derived data stays out of git: the fetched-text cache is regenerated, and `.sync.json` is this
// clone's state against the database.
const GITIGNORE = ".cache/\n.sync.json\n";

/** The frontmatter columns, in the order a new row writes them. */
const COLUMNS = [
  "title",
  "kind",
  "links",
  "added",
  "published",
  "read",
  "tags",
  "suggested_tags",
  "entities",
  "interfaces",
  "cites",
  "related",
  "authors",
  "meta",
  "from",
  "linked",
] as const satisfies readonly (keyof Item)[];

/** A change to a row: any column, the note, the overview, the abstract, or the digest. The list changes only through `move`. */
export type ItemPatch = Partial<
  Pick<Item, (typeof COLUMNS)[number] | "note" | "overview" | "abstract" | "digest">
>;

/** Colors handed to tags in order, the first time each enters any row's `tags`. The user may edit them in graph.toml. */
const TAG_COLORS = ["#3d7bff", "#ff4fd8", "#2ee6a6", "#ffd23d", "#ff6b3d", "#a66bff", "#3de0ff", "#9dff3d"];

const today = () => new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD in the local zone

async function exists(file: string) {
  return stat(file).then(
    () => true,
    () => false,
  );
}

/** Create a graph folder. Returns false when it already is one. */
export async function initGraph(dir: string, name = path.basename(dir)): Promise<boolean> {
  if (await exists(path.join(dir, GRAPH_FILE))) return false;
  await mkdir(dir, { recursive: true });
  await Promise.all(LISTS.map((list) => mkdir(path.join(dir, list), { recursive: true })));
  await writeFile(path.join(dir, GRAPH_FILE), `${stringifyToml({ name, half_life_days: 365 })}\n`);
  await writeFile(path.join(dir, ".gitignore"), GITIGNORE, { flag: "a" });
  return true;
}

/**
 * Keep `.lilac/graphs/` out of the project's git. The database is the truth, and lilac checks out a branch
 * per question, so a tracked clone would flip to stale rows and push them.
 */
export async function ignoreGraphsDir(project: string) {
  const file = path.join(project, ".lilac", ".gitignore");
  const current = await readFile(file, "utf8").catch(() => "");
  if (current.split("\n").includes("graphs/")) return;
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${current && !current.endsWith("\n") ? `${current}\n` : current}graphs/\n`);
}

async function readConfig(dir: string): Promise<GraphConfig> {
  const file = path.join(dir, GRAPH_FILE);
  if (!(await exists(file)))
    throw new GraphError(`${dir} is not a graph (no ${GRAPH_FILE}). Run \`lilac graph init ${dir}\`.`);
  const toml = parseToml(await readFile(file, "utf8")) as Record<string, unknown>;
  const tags = (toml.tags ?? {}) as Record<string, { color?: string; about?: string }>;
  return {
    name: typeof toml.name === "string" ? toml.name : path.basename(dir),
    about: typeof toml.about === "string" ? toml.about.trim() : "",
    half_life_days: typeof toml.half_life_days === "number" ? toml.half_life_days : 365,
    wikilinks: toml.wikilinks === true,
    tags: Object.fromEntries(
      Object.entries(tags).map(([tag, value]) => [
        tag,
        { color: value.color ?? "", about: value.about ?? "" },
      ]),
    ),
    suggested: Object.fromEntries(
      Object.entries((toml.suggested ?? {}) as Record<string, { reason?: string; by?: string }>).map(
        ([tag, value]) => [tag, { reason: value.reason ?? "", by: value.by ?? "" }],
      ),
    ),
    dismissed: toList(toml.dismissed),
  };
}

/**
 * The graph a command acts on. `flag` is `--graph`: a folder anywhere, or a name under `.lilac/graphs/`.
 * Without it: the graph the working directory is inside, else the project's only graph.
 */
export async function resolveGraph(project: string, flag?: string): Promise<string> {
  const hasGraph = (dir: string) => exists(path.join(dir, GRAPH_FILE));
  if (flag) {
    for (const dir of [path.resolve(project, flag), path.join(project, GRAPHS_DIR, flag)])
      if (await hasGraph(dir)) return dir;
  } else {
    for (let dir = project, parent = ""; dir !== parent; parent = dir, dir = path.dirname(dir))
      if (await hasGraph(dir)) return dir;
  }

  const root = path.join(project, GRAPHS_DIR);
  const names = await readdir(root).catch(() => []);
  const found = (
    await Promise.all(names.map(async (name) => ((await hasGraph(path.join(root, name))) ? name : "")))
  )
    .filter(Boolean)
    .map((name) => path.join(root, name));
  if (!flag && found.length === 1) return found[0];
  const candidates = found.length ? ` Graphs here: ${found.join(", ")}.` : " Run `lilac graph init <name>`.";
  throw new GraphError(
    flag ? `No graph ${flag}.${candidates}` : `No single graph to use; pass --graph.${candidates}`,
  );
}

/** A draft or patch without its undefined fields, so an unset option never overwrites a default. */
const defined = <T extends object>(fields: T): Partial<T> =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as Partial<T>;

/** Reader leniency: a column may be a scalar, a list, or a nested list (an unquoted `[[id]]`). */
const toList = (value: unknown): string[] => [value ?? []].flat(2).map(String);
const isMeta = (value: unknown) => typeof value === "object" && value !== null && !Array.isArray(value);
// A parsed artefact's highlights, until the file changes. Graph reads reopen the folder often.
const highlightCache = new Map<string, { stamp: string; highlights: Highlight[] }>();

/** The highlights in an artefact file, or none when it is missing. Page marks (text boxes, pen) are left out. */
async function readHighlights(file: string): Promise<Highlight[] | undefined> {
  const info = await stat(file).catch(() => undefined);
  if (!info) return undefined;
  const stamp = `${info.mtimeMs}:${info.size}`;
  const cached = highlightCache.get(file);
  if (cached?.stamp === stamp) return cached.highlights;
  const highlights = readAnnotations(await readFile(file, "utf8")).filter(
    (mark): mark is Highlight => mark.kind === "highlight",
  );
  highlightCache.set(file, { stamp, highlights });
  return highlights;
}

const toOptional = (value: unknown) => (value == null ? undefined : String(value));
// `[[id]]` and `[[id|alias]]` are both the id.
const unwikilink = (value: string) => /^\[\[([^|\]]+)(?:\|.*)?\]\]$/.exec(value)?.[1] ?? value;

/** Split what follows the frontmatter: the note runs to the first heading, the body is the rest. */
function splitContent(content: string): { note: string; body: string } {
  const heading = /^#{1,6}\s/m.exec(content)?.index ?? content.length;
  return { note: content.slice(0, heading).trim(), body: content.slice(heading) };
}

/** The text that follows the frontmatter for a note and a body: a blank line, the note, then the body. */
const composeContent = (note: string, body: string) =>
  note || body ? `\n${note && body ? `${note}\n\n${body}` : note ? `${note}\n` : body}` : "";

/** A `## <name>` section of a body as a range: from its heading to the next heading of level 1 or 2. */
function findSection(body: string, name: string): { start: number; end: number } | undefined {
  const heading = new RegExp(`^## ${name}[ \\t]*$`, "im").exec(body);
  if (!heading) return undefined;
  const afterHeading = heading.index + heading[0].length;
  const next = /^#{1,2}\s/m.exec(body.slice(afterHeading));
  return { start: heading.index, end: next ? afterHeading + next.index : body.length };
}

/** A section's text without its heading, or empty when the body has none. */
function readSection(body: string, name: string): string {
  const range = findSection(body, name);
  return range
    ? body
        .slice(range.start, range.end)
        .replace(new RegExp(`^## ${name}[ \\t]*`, "i"), "")
        .trim()
    : "";
}

/**
 * Put `text` in the body's `## <name>` section, keeping every other byte. Empty text removes the section. A new
 * section goes first (the overview, read before the rest) or last (the abstract, as the platform appends it).
 */
function setSection(body: string, name: string, text: string, at: "start" | "end"): string {
  const block = text.trim() ? `## ${name}\n\n${text.trim()}\n` : "";
  const range = findSection(body, name);
  if (!range) {
    if (!block) return body;
    if (at === "end") return body ? `${body.trimEnd()}\n\n${block}` : block;
    return `${block}${body ? `\n${body}` : ""}`;
  }
  const rest = body.slice(range.end);
  return body.slice(0, range.start) + block + (block && rest ? "\n" : "") + rest;
}

function parseRow(id: string, list: List, text: string): Item {
  const { frontmatter, body: content } = splitFrontmatter(text);
  let fields: Record<string, unknown>;
  try {
    fields = (parseYaml(frontmatter.replace(/^---\n/, "").replace(/\n---\n?$/, "")) ?? {}) as Record<
      string,
      unknown
    >;
  } catch (error) {
    throw new GraphError(`${list}/${id}.md: ${error instanceof Error ? error.message : error}`);
  }
  const links = toList(fields.links);
  const { note, body } = splitContent(content);
  return {
    id,
    list,
    title: toOptional(fields.title) ?? id,
    kind: toOptional(fields.kind) ?? (links[0] ? kindOf(links[0]) : "other"),
    links,
    added: toOptional(fields.added) ?? "",
    published: toOptional(fields.published),
    read: fields.read === true,
    tags: toList(fields.tags),
    suggested_tags: toList(fields.suggested_tags),
    entities: toList(fields.entities),
    interfaces: toList(fields.interfaces),
    cites: toList(fields.cites).map(unwikilink),
    related: toList(fields.related).map(unwikilink),
    auto_cites: fields.auto_cites == null ? undefined : toList(fields.auto_cites).map(unwikilink),
    auto_related: fields.auto_related == null ? undefined : toList(fields.auto_related).map(unwikilink),
    authors: fields.authors == null ? undefined : toList(fields.authors),
    meta: isMeta(fields.meta) ? (fields.meta as Item["meta"]) : undefined,
    from: toOptional(fields.from),
    linked: toOptional(fields.linked),
    review: fields.review === "accepted" || fields.review === "rejected" ? fields.review : undefined,
    human_note: toOptional(fields.human_note)?.trim() || undefined,
    human_edited: fields.human_edited == null ? undefined : toList(fields.human_edited),
    ai_original: isMeta(fields.ai_original) ? (fields.ai_original as Item["ai_original"]) : undefined,
    // The server notes a PDF it holds in the row; the PDF itself comes down only when opened.
    pdf: isMeta(fields.pdf) && "sha256" in (fields.pdf as object) ? true : undefined,
    original: readOriginal(fields.original),
    note,
    body,
    overview: readSection(body, "Overview"),
    abstract: readSection(body, "Abstract"),
    digest: readSection(body, "Digest"),
  };
}

/** The server notes a row's file as `original: {path, type, bytes, sha256}`; the bytes come down only when opened. */
function readOriginal(column: unknown): Item["original"] {
  const { path, type, bytes } = (isMeta(column) ? column : {}) as Record<string, unknown>;
  return typeof path === "string" && typeof bytes === "number"
    ? { path, type: typeof type === "string" ? type : "application/octet-stream", bytes }
    : undefined;
}

export type Graph = Awaited<ReturnType<typeof openGraph>>;

/**
 * Read every row once, then serve reads from memory and keep memory in step with our own writes.
 * It is a snapshot: another process's later writes show up when the graph is opened again.
 */
export async function openGraph(dir: string) {
  const config = await readConfig(dir);
  const rows = new Map<string, Item>();
  const rowFile = (list: List, id: string) => path.join(dir, list, `${id}.md`);

  const artefactFile = (id: string) => path.join(dir, ARTEFACTS_DIR, `${id}.html`);

  /** The row with its artefact's path and highlights, when it has an artefact file. */
  async function withArtefact(item: Item): Promise<Item> {
    const highlights = await readHighlights(artefactFile(item.id));
    return highlights ? { ...item, artefact: `${ARTEFACTS_DIR}/${item.id}.html`, highlights } : item;
  }

  for (const list of LISTS) {
    const files = (await readdir(path.join(dir, list)).catch(() => []))
      .filter((file) => file.endsWith(".md"))
      .sort();
    for (const file of files) {
      const id = file.slice(0, -3);
      const clash = rows.get(id);
      if (clash) throw new GraphError(`${id} is in both ${clash.list}/ and ${list}/. Rename one.`);
      rows.set(
        id,
        await withArtefact(parseRow(id, list, await readFile(path.join(dir, list, file), "utf8"))),
      );
    }
  }

  /** Write a document and its content as one row file, and return the row as the file now reads. */
  async function save(list: List, id: string, doc: Document, content: string, flag: "w" | "wx") {
    const text = `---\n${doc.toString({ lineWidth: 0, flowCollectionPadding: false })}---\n${content}`;
    await mkdir(path.join(dir, list), { recursive: true });
    await writeFile(rowFile(list, id), text, { flag });
    const item = await withArtefact(parseRow(id, list, text));
    rows.set(id, item);
    return item;
  }

  /** Change graph.toml. Keys this code does not know stay as they were. Empty tables are left out. */
  async function editConfig(change: (config: GraphConfig) => void) {
    change(config);
    const file = path.join(dir, GRAPH_FILE);
    const toml = parseToml(await readFile(file, "utf8")) as Record<string, unknown>;
    const { tags, suggested, dismissed } = config;
    for (const [key, value] of Object.entries({ tags, suggested, dismissed })) {
      if (Object.keys(value).length) toml[key] = value;
      else delete toml[key];
    }
    if (config.about) toml.about = config.about;
    else delete toml.about;
    await writeFile(file, `${stringifyToml(toml)}\n`);
  }

  /** A tag gets the next palette color the first time any row holds it. */
  async function colorTags(tags: string[] = []) {
    const fresh = tags.filter((tag) => !(tag in config.tags));
    if (fresh.length === 0) return;
    await editConfig(() => {
      for (const tag of fresh)
        config.tags[tag] = {
          color: TAG_COLORS[Object.keys(config.tags).length % TAG_COLORS.length],
          about: "",
        };
    });
  }

  /** Set one column. Lists of ids follow `wikilinks`; short lists stay on one line, links stay a block. */
  function setColumn(doc: Document, key: (typeof COLUMNS)[number], value: unknown) {
    if (value === undefined || (key === "meta" && Object.keys(value as object).length === 0)) {
      doc.delete(key);
      return;
    }
    const ids = key === "cites" || key === "related";
    const written = config.wikilinks && ids ? (value as string[]).map((id) => `[[${id}]]`) : value;
    const node = doc.createNode(written);
    if (isSeq(node) && key !== "links") node.flow = true;
    doc.set(key, node);
  }

  const graph = {
    dir,
    config,
    editConfig,

    /** Rows of one list, or of all lists, in id order. */
    list: (list?: List): Item[] => [...rows.values()].filter((item) => !list || item.list === list),

    get: (id: string): Item | undefined => rows.get(id),

    /** The row that shares any canonical link key with `links`, in any list. */
    find(links: string[]): Item | undefined {
      const wanted = new Set(links.map(canonicalRef));
      return [...rows.values()].find((item) => item.links.some((link) => wanted.has(canonicalRef(link))));
    },

    /** A row by id, or by an id prefix that only one row has. */
    resolve(wanted: string): Item {
      const exact = rows.get(wanted);
      if (exact) return exact;
      const matches = [...rows.keys()].filter((id) => id.startsWith(wanted));
      if (matches.length === 1) return rows.get(matches[0]) as Item;
      if (matches.length > 1) throw new GraphError(`${wanted} is ambiguous: ${matches.join(", ")}.`, 3);
      throw new GraphError(`No row ${wanted}.`, 4);
    },

    /** Create a row, or return the one that already has any of these links. */
    async add(draft: ItemDraft): Promise<{ item: Item; created: boolean }> {
      if (draft.links.length === 0) throw new GraphError("A row needs at least one link.", 2);
      const known = graph.find(draft.links);
      if (known) return { item: known, created: false };

      // The id is a slug of the title. Fall back to the link, then add a number on a clash.
      const title = draft.title ?? draft.links[0];
      let base = "item";
      for (const text of [draft.title, canonicalRef(draft.links[0])]) {
        if (!text) continue;
        try {
          base = slug(text);
          break;
        } catch {
          // No usable words in this text; try the next.
        }
      }
      let id = base;
      for (let n = 2; rows.has(id); n++) id = `${base}-${n}`;

      const list = draft.list ?? "items";
      const doc = new Document();
      const row = {
        kind: kindOf(draft.links[0]),
        added: today(),
        read: false,
        tags: [],
        suggested_tags: [],
        entities: [],
        interfaces: [],
        cites: [],
        related: [],
        ...defined(draft),
        title,
      };
      for (const key of COLUMNS) setColumn(doc, key, row[key as keyof typeof row]);
      // A fetched body already holds the abstract; one named in the draft replaces it.
      let body = setSection(draft.body ?? "", "Overview", draft.overview ?? "", "start");
      if (draft.abstract !== undefined) body = setSection(body, "Abstract", draft.abstract, "end");
      const item = await save(list, id, doc, composeContent(draft.note ?? "", body), "wx");
      await colorTags(item.tags);
      return { item, created: true };
    },

    /** Change columns or the note of a row. Unknown keys, comments, and the body stay as written. */
    async update(id: string, patch: ItemPatch): Promise<Item> {
      const item = graph.resolve(id);
      // Text a person rewrote is theirs: refuse a different text, so no agent clobbers it (the platform's 409).
      for (const [field, column] of [
        ["overview", "summary"],
        ["digest", "digest"],
      ] as const)
        if (field in patch && patch[field] !== item[field] && item.human_edited?.includes(column))
          throw new GraphError(
            `A person rewrote the ${field} of ${item.id}. Leave it as it is; their text is authoritative.`,
          );
      const { frontmatter, body: content } = splitFrontmatter(
        await readFile(rowFile(item.list, item.id), "utf8"),
      );
      const doc = parseDocument(frontmatter.replace(/^---\n/, "").replace(/\n---\n?$/, ""));
      for (const key of COLUMNS) if (key in patch) setColumn(doc, key, patch[key]);
      // Only a note, overview, abstract or digest change rewrites what follows the frontmatter; otherwise it stays as it is.
      let body = item.body;
      if ("overview" in patch) body = setSection(body, "Overview", patch.overview ?? "", "start");
      if ("abstract" in patch) body = setSection(body, "Abstract", patch.abstract ?? "", "end");
      // The digest is kept as the agent wrote it; the platform checks it when the row syncs.
      if ("digest" in patch) body = setSection(body, "Digest", patch.digest ?? "", "end");
      const next =
        "note" in patch || "overview" in patch || "abstract" in patch || "digest" in patch
          ? composeContent(patch.note ?? item.note, body)
          : content;
      const saved = await save(item.list, item.id, doc, next, "w");
      await colorTags(saved.tags);
      return saved;
    },

    /** Move a row to another list. Moving to the list it is in changes nothing. */
    async move(id: string, to: List): Promise<Item> {
      const item = graph.resolve(id);
      if (item.list === to) return item;
      await mkdir(path.join(dir, to), { recursive: true });
      await rename(rowFile(item.list, item.id), rowFile(to, item.id));
      const moved = { ...item, list: to };
      rows.set(item.id, moved);
      return moved;
    },

    /** Put an HTML file on a row as its artefact, replacing the one it had. The caller has merged any marks. */
    async setArtefact(id: string, html: string): Promise<Item> {
      const item = graph.resolve(id);
      await mkdir(path.join(dir, ARTEFACTS_DIR), { recursive: true });
      await writeFile(artefactFile(item.id), html);
      const next = await withArtefact(item);
      rows.set(item.id, next);
      return next;
    },

    /** Delete a row's artefact file; the row stays. The next `push` removes it from the database too. */
    async removeArtefact(id: string): Promise<Item> {
      const item = graph.resolve(id);
      await rm(artefactFile(item.id), { force: true });
      const { artefact: _file, highlights: _marks, ...bare } = item;
      rows.set(item.id, bare);
      return bare;
    },

    /** The artefact's text, or undefined when the row has none. */
    readArtefact: (id: string) => readFile(artefactFile(id), "utf8").catch(() => undefined),

    /**
     * Create the row, or write the draft's fields onto the row that has any of its links.
     * Running it twice with the same draft leaves the same files. The body is written only on create.
     */
    async upsert(draft: ItemDraft): Promise<{ item: Item; created: boolean }> {
      const result = await graph.add(draft);
      if (result.created) return result;
      const { list, body: _body, ...fields } = draft;
      const patch = defined(fields);
      const updated = Object.keys(patch).length ? await graph.update(result.item.id, patch) : result.item;
      return { item: list ? await graph.move(updated.id, list) : updated, created: false };
    },
  };
  return graph;
}
