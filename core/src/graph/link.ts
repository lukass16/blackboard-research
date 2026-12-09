import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { htmlToMarkdown } from "../context/links/page.js";
import { getWork } from "../literature/openalex.js";
import type { Services } from "./metadata.js";
import { canonicalRef } from "./refs.js";
import type { Graph } from "./store.js";
import type { Item } from "./types.js";

/**
 * Citation edges. Two finders each answer "which of these rows does this row cite?", and their answers
 * are unioned. OpenAlex reads the row's reference list; the text scan reads the row's page for the other
 * rows' ids, DOIs, repos and titles. Both cache what they fetch under the graph's `.cache/`.
 */

/** One link run: where to reach the network, and whether OpenAlex has failed (so the rest skip it). */
export type Run = Services & { openalexDown?: string };

/** Ids the row cites among `others`, or undefined when the finder had nothing to read for this row. */
type Finder = (graph: Graph, item: Item, others: Item[], run: Run) => Promise<string[] | undefined>;

const today = () => new Date().toLocaleDateString("en-CA");

const cacheFile = (graph: Graph, kind: "refs" | "text", name: string) =>
  path.join(graph.dir, ".cache", kind, name.replace(/[^\w.-]+/g, "_"));

async function cached(file: string) {
  return readFile(file, "utf8").catch(() => undefined);
}

async function cache(file: string, text: string) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, text);
}

/** Remember a row's OpenAlex reference list, so linking it later costs no request. */
export const cacheRefs = (graph: Graph, openalex: string, refs: string[]) =>
  cache(cacheFile(graph, "refs", `${openalex}.json`), JSON.stringify(refs));

/** Lowercase letters and digits only, words joined by one space: the form both sides are compared in. */
const norm = (text: string) =>
  ` ${text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()} `;

const openalexOf = (item: Item) => (typeof item.meta?.openalex === "string" ? item.meta.openalex : undefined);

/** The DOI that finds a row's work in OpenAlex: its own, or the one arXiv gives every paper. */
const doiOf = (item: Item) =>
  item.links.map(canonicalRef).flatMap((ref) => {
    if (ref.startsWith("arxiv:")) return [`10.48550/arXiv.${ref.slice("arxiv:".length)}`];
    return ref.startsWith("doi:") ? [ref.slice("doi:".length)] : [];
  })[0];

const fromOpenAlex: Finder = async (graph, item, others, run) => {
  let id = openalexOf(item);
  // A row with no OpenAlex id (from the literature tools, or pulled from the platform) is looked up by DOI.
  const key = id ?? doiOf(item);
  if (!key) return undefined;
  let refs: string[];
  const known = id && (await cached(cacheFile(graph, "refs", `${id}.json`)));
  if (known) refs = JSON.parse(known);
  else {
    if (run.openalexDown) throw new Error(run.openalexDown);
    try {
      const work = await getWork(run.http, key);
      id = work.id.replace(/^https?:\/\/openalex\.org\//, "");
      refs = (work.referenced_works ?? []).map((url) => url.replace(/^https?:\/\/openalex\.org\//, ""));
      await cacheRefs(graph, id, refs);
      // Keep the id on the row, so the rows that cite it can find it too.
      if (!openalexOf(item)) await graph.update(item.id, { meta: { ...item.meta, openalex: id } });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      // A work OpenAlex does not have is just a row without a record; any other failure (a rate limit) stops the rest.
      if (/answered 404/.test(reason)) return undefined;
      run.openalexDown = reason;
      throw error;
    }
  }
  const cited = new Set(refs);
  return others.filter((other) => cited.has(openalexOf(other) ?? "")).map((other) => other.id);
};

/** The page that lists what a row cites: arXiv's HTML for an arXiv paper, else the row's first link. */
function pageUrl(item: Item) {
  const key = item.links.map(canonicalRef).find((ref) => ref.startsWith("arxiv:"));
  return key ? `https://arxiv.org/html/${key.slice("arxiv:".length)}` : item.links[0];
}

/** Whether a normalized page names a row: by arXiv id, DOI, repo path, or the start of its title. */
function mentions(page: string, other: Item) {
  const keys = other.links.map(canonicalRef).flatMap((ref) => {
    const [scheme, key = ""] = [ref.split(":")[0], ref.slice(ref.indexOf(":") + 1)];
    return ["arxiv", "doi", "github"].includes(scheme ?? "") ? [norm(key).trim()] : [];
  });
  // An id may be followed by a version (`v2`); a title is cut at 60 characters and so may end mid-word.
  const byKey = keys.some((key) => new RegExp(` ${key}(?:v\\d+)? `).test(page));
  const title = norm(other.title).trim();
  return byKey || (title.length >= 20 && page.includes(` ${title.slice(0, 60)}`));
}

const fromText: Finder = async (graph, item, others, run) => {
  const file = cacheFile(graph, "text", `${item.id}.txt`);
  let text = await cached(file);
  if (text === undefined) {
    const url = pageUrl(item);
    if (!url) return undefined;
    const page = await run.http.get(url, run.gate);
    // A PDF or other binary answer has no text to scan.
    if (page.body === "") return undefined;
    text = /html/.test(page.type) || page.type === "" ? htmlToMarkdown(page.body, url) : page.body;
    await cache(file, text);
  }
  const page = norm(text);
  // A paper cannot cite a later one, so a mention of a newer row is a mention in passing.
  const newer = (other: Item) => item.published && other.published && other.published > item.published;
  return others.filter((other) => !newer(other) && mentions(page, other)).map((other) => other.id);
};

const FINDERS = { openalex: fromOpenAlex, text: fromText };

/** What scanning one row found. `by` says which finders saw each edge; `skipped` names finders that failed. */
export type Link = {
  id: string;
  edges: { from: string; to: string; by: (keyof typeof FINDERS)[] }[];
  skipped: Record<string, string>;
  unread: boolean; // no finder had anything to read for this row
};

/** Run both finders for one row against some others. A finder that throws is skipped and named. */
async function scan(graph: Graph, item: Item, others: Item[], run: Run) {
  const edges = new Map<string, Link["edges"][number]>();
  const skipped: Record<string, string> = {};
  let read = false;
  for (const [name, find] of Object.entries(FINDERS) as [keyof typeof FINDERS, Finder][]) {
    try {
      const found = await find(graph, item, others, run);
      read ||= found !== undefined;
      for (const to of found ?? [])
        edges.set(to, { from: item.id, to, by: [...(edges.get(to)?.by ?? []), name] });
    } catch (error) {
      skipped[name] = error instanceof Error ? error.message : String(error);
    }
  }
  return { edges: [...edges.values()], skipped, read };
}

/**
 * Scan one row and write its `cites`, then check the rows already scanned for this one (a newly added
 * older paper may be cited by a newer row). A row is scanned once: `linked` is stamped, and only `force`
 * rescans. Edges are only ever added, so one the user removed returns only on `force`.
 */
export async function linkItem(graph: Graph, item: Item, run: Run, force = false): Promise<Link | undefined> {
  if (item.linked && !force) return undefined;
  const nodes = graph.list("items").filter((other) => other.id !== item.id);
  const forward = await scan(graph, item, nodes, run);

  // The forward scan may have stamped the row's OpenAlex id, which the rows scanned earlier need to match it.
  const stamped = graph.resolve(item.id);
  const backward: Link["edges"] = [];
  for (const scanned of nodes.filter((other) => other.linked)) {
    // An edge the row already holds was found when it was scanned.
    for (const edge of (await scan(graph, scanned, [stamped], run)).edges)
      if (!scanned.cites.includes(edge.to)) backward.push(edge);
  }

  // A row is stamped unless every finder failed (say, offline), so the next `link` retries it.
  const failed = Object.keys(forward.skipped).length > 0 && !forward.read;
  const cites = [...new Set([...item.cites, ...forward.edges.map((edge) => edge.to)])];
  await graph.update(item.id, { cites, ...(failed ? {} : { linked: today() }) });
  for (const edge of backward) {
    const row = graph.resolve(edge.from);
    await graph.update(row.id, { cites: [...new Set([...row.cites, edge.to])] });
  }
  return {
    id: item.id,
    edges: [...forward.edges, ...backward],
    skipped: forward.skipped,
    unread: !forward.read,
  };
}
