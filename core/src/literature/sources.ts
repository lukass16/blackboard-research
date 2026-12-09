import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { htmlToMarkdown } from "../context/links/page.js";
import { GRAPHS_DIR, type Graph, ignoreGraphsDir, initGraph, LIBRARY, openGraph } from "../graph/store.js";
import type { Item, ItemDraft } from "../graph/types.js";
import { graphDir } from "../profiles/graphs.js";
import { formatBibtex } from "./bibtex.js";
import { readLegacySources } from "./legacy.js";
import type { Paper, Source, SourceRow } from "./types.js";

/**
 * The project's papers are graph rows. The shared `library` graph holds the ones `add_source` caches, and any
 * other graph may hold more. A row is citable when its `meta.cite` has a citation key. A note may cite only a
 * key that a row has, which keeps invented references out.
 */

export const BIBLIOGRAPHY = "references.bib";

/** MyST citation role: {cite}`a,b`, also {cite:t} and {cite:p}. */
const CITE = /\{cite(?::[pt])?\}`([^`\n]+)`/g;

/** Ids cited in a note's prose. Fenced code is skipped: it may show the syntax without citing. */
export function citedIds(markdown: string): string[] {
  const prose = markdown.replace(/^(```|~~~)[\s\S]*?^\1/gm, "");
  const ids = [...prose.matchAll(CITE)].flatMap(([, list = ""]) => list.split(",").map((id) => id.trim()));
  return [...new Set(ids.filter(Boolean))];
}

/** `agrawal2019nonlinear`: first author's family name, year, first long word of the title. */
function makeId(paper: Paper, taken: Set<string>) {
  const ascii = (text: string) =>
    text
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
  const family = ascii(paper.authors[0]?.split(/\s+/).pop() ?? "").replace(/[^a-z0-9]/g, "");
  const word =
    ascii(paper.title)
      .split(/[^a-z0-9]+/)
      .find((w) => w.length > 3 && !STOP.has(w)) ?? "";
  const base = `${family || "source"}${paper.year ?? ""}${word}`;
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}${n}`;
  return id;
}

const STOP = new Set(["with", "from", "that", "this", "using", "their", "into", "toward", "towards"]);

/**
 * The row for a paper. Any of its links finds the paper again, so the same DOI, arXiv id or ref is one row.
 * The citation key, where it came from, and its hash sit in `meta`, so `references.bib` and `{cite}` keep working.
 */
function rowOf(source: Source): ItemDraft {
  const links = [
    source.url,
    source.doi && `doi:${source.doi}`,
    source.arxiv && `arxiv:${source.arxiv}`,
    // A cached web page is found by its address alone.
    !source.ref.startsWith("link:") && source.ref,
  ].filter((link): link is string => Boolean(link));
  const meta = {
    cite: source.id,
    ref: source.ref,
    hash: source.hash,
    accessed: source.accessed,
    venue: source.venue,
    doi: source.doi,
    arxiv: source.arxiv,
    openalex: source.ref.startsWith("openalex:") ? source.ref.slice("openalex:".length) : undefined,
  };
  return {
    links,
    title: source.title.replace(/\s+/g, " "),
    kind: source.ref.startsWith("link:") ? undefined : "paper",
    authors: source.authors,
    published: source.date ?? (source.year ? String(source.year) : undefined),
    // A row's abstract ends at the next level 1 or 2 heading, so a page's own headings step down to level 3.
    abstract: source.abstract.replace(/^#{1,2}(?=\s)/gm, "###"),
    meta: Object.fromEntries(Object.entries(meta).filter(([, value]) => value)) as Record<string, string>,
  };
}

export async function openSources(root: string) {
  /**
   * The library, or `undefined` when the project has none yet. It is made when a paper is added, or when the
   * old `.lilac/sources` cache exists, which is imported into it once with its citation keys. The old files stay.
   */
  async function openLibrary(create = false): Promise<Graph | undefined> {
    const dir = graphDir(root, LIBRARY);
    const existing = await openGraph(dir).catch(() => undefined);
    if (existing) return existing;
    const legacy = await readLegacySources(root);
    if (!create && legacy.length === 0) return undefined;
    await initGraph(dir, LIBRARY);
    await ignoreGraphsDir(root);
    const library = await openGraph(dir);
    for (const source of legacy) await library.add(rowOf(source));
    return library;
  }

  /** The project's graphs, the library first, or just the named ones (a graph that is missing is skipped). */
  async function openGraphs(names?: readonly string[]): Promise<Graph[]> {
    const library = await openLibrary();
    const folders = await readdir(path.join(root, GRAPHS_DIR)).catch(() => [] as string[]);
    const wanted = names ?? [LIBRARY, ...folders.filter((name) => name !== LIBRARY && !name.startsWith("."))];
    const opened = await Promise.all(
      wanted.map((name) =>
        name === LIBRARY ? library : openGraph(graphDir(root, name)).catch(() => undefined),
      ),
    );
    return opened.filter((graph): graph is Graph => graph !== undefined);
  }

  const sourceOf = (graph: Graph, item: Item): SourceRow | undefined => {
    const text = (key: string) =>
      typeof item.meta?.[key] === "string" ? (item.meta[key] as string) : undefined;
    const id = text("cite");
    if (!id) return undefined;
    return {
      id,
      ref: text("ref") ?? "",
      title: item.title,
      authors: item.authors ?? [],
      year: Number(item.published?.slice(0, 4)) || undefined,
      date: item.published?.length === 10 ? item.published : undefined,
      venue: text("venue"),
      url: item.links[0] ?? "",
      doi: text("doi"),
      arxiv: text("arxiv"),
      abstract: item.abstract,
      accessed: text("accessed") ?? item.added,
      hash: text("hash") ?? "",
      file: path.relative(root, path.join(graph.dir, item.list, `${item.id}.md`)),
    };
  };

  /** Papers with a citation key in the named graphs (all of the project's by default), by key. */
  async function list(names?: readonly string[]): Promise<SourceRow[]> {
    const sources = new Map<string, SourceRow>();
    for (const graph of await openGraphs(names))
      for (const item of graph.list()) {
        const source = sourceOf(graph, item);
        if (source && !sources.has(source.id)) sources.set(source.id, source);
      }
    return [...sources.values()].sort((a, b) => a.id.localeCompare(b.id));
  }

  /**
   * What each keyed paper says, by key: its abstract and, when the row has one, its converted artefact. Never the
   * overview, which an agent wrote. Quotes in a report are checked against this.
   */
  async function readTexts(names?: readonly string[]): Promise<Map<string, string>> {
    const texts = new Map<string, string>();
    for (const graph of await openGraphs(names))
      for (const item of graph.list()) {
        const key = item.meta?.cite;
        if (typeof key !== "string" || texts.has(key)) continue;
        const artefact = item.artefact
          ? htmlToMarkdown(await readFile(path.join(graph.dir, item.artefact), "utf8").catch(() => ""), "")
          : "";
        texts.set(key, [item.abstract, artefact].filter(Boolean).join("\n\n"));
      }
    return texts;
  }

  /** `references.bib` is always the keyed papers of the project's graphs and nothing else, so it can be rebuilt at will. */
  async function writeBibliography() {
    const sources = await list();
    await writeFile(
      path.join(root, BIBLIOGRAPHY),
      sources.map(formatBibtex).join("\n\n") + (sources.length ? "\n" : ""),
    );
  }

  return {
    list,
    readTexts,

    /**
     * Add a paper to `graph` (the library by default), or return the row it already has there (same ref, DOI,
     * arXiv id, or address). A paper another graph already holds keeps its citation key. `refresh` rewrites the
     * row in place, for a web page that may have changed. `onAdded` runs on a row that is new to `graph`.
     */
    async add(
      paper: Paper,
      {
        refresh = false,
        graph: name = LIBRARY,
        onAdded,
      }: { refresh?: boolean; graph?: string; onAdded?: (graph: Graph, item: Item) => Promise<void> } = {},
    ): Promise<{ source: SourceRow; added: boolean }> {
      const target = name === LIBRARY ? await openLibrary(true) : await openGraph(graphDir(root, name));
      if (!target) throw new Error("The library could not be opened");
      const elsewhere = (await openGraphs()).filter((graph) => graph.dir !== target.dir);
      const links = rowOf({ ...paper, id: "", accessed: "", hash: "" }).links;
      const same = target.find(links);
      const known = same ?? elsewhere.map((graph) => graph.find(links)).find(Boolean);
      const taken = new Set(
        [target, ...elsewhere].flatMap((graph) => graph.list().map((item) => item.meta?.cite as string)),
      );
      const source: Source = {
        ...paper,
        id: (known?.meta?.cite as string | undefined) ?? makeId(paper, taken),
        accessed: new Date().toISOString().slice(0, 10),
        hash: createHash("sha256").update(`${paper.title}\n${paper.abstract}`).digest("hex").slice(0, 16),
      };
      if (same && !refresh) return { source: sourceOf(target, same) as SourceRow, added: false };
      // A refresh keeps the keys other tools wrote in `meta`.
      const draft = rowOf(source);
      const { item } = await target.upsert(
        same ? { ...draft, meta: { ...same.meta, ...draft.meta } } : draft,
      );
      if (!same) await onAdded?.(target, item);
      await writeBibliography();
      return { source: sourceOf(target, item) as SourceRow, added: !same };
    },

    writeBibliography,

    /** Throws if `markdown` cites a key that no row has, among the named graphs (all of the project's by default). */
    async assertCitable(markdown: string, names?: readonly string[]) {
      const cited = citedIds(markdown);
      if (cited.length === 0) return;
      const known = new Set((await list(names)).map((source) => source.id));
      const unknown = cited.filter((id) => !known.has(id));
      if (unknown.length > 0) {
        throw new Error(
          `Unknown source: ${unknown.join(", ")}. Cite only cached sources; search the literature and add the paper first.`,
        );
      }
    },
  };
}

export type Sources = Awaited<ReturnType<typeof openSources>>;
