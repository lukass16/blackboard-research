import { buildGraph } from "./build.js";
import type { Edge, GraphConfig, Item } from "./types.js";

/**
 * `query`: question to rows, for an agent. Lexical and local: BM25 over the rows of `items/`, faded by
 * age, boosted on the frontier, widened by one hop along the edges, then printed up to a token budget.
 * No embeddings and no model call, so it runs offline and costs nothing.
 */

export type QueryOptions = {
  budget?: number; // tokens, counted as characters / 4
  tags?: string[]; // keep only rows that hold every one of these confirmed tags
  includeRejected?: boolean; // rows a person rejected are left out unless asked for, and rank last
  dir?: string; // where the graph folder is, so each row can name its file
  now?: Date; // the clock, injectable so tests are deterministic
};

/** A ranked row with the text that prints for it. `via` names the hit it was reached from, if any. */
export type Hit = { id: string; score: number; via?: string; text: string };

export const DEFAULT_BUDGET = 2000;

// BM25F: weight per part of a row. Title, tags and entities say what a row is about; the rest is detail.
// What the user highlighted and wrote on an artefact counts like their notes.
const WEIGHTS = {
  title: 3,
  tags: 3,
  entities: 3,
  note: 2,
  human_note: 2,
  overview: 2,
  highlights: 2,
  body: 1,
} as const;
const K1 = 1.2; // how fast repeating a term stops helping
const B = 0.75; // how much a long row is penalised
const FLOOR = 0.25; // age never fades a row below this share of its score
const FRONTIER_BOOST = 1.5;
const SEEDS = 5; // the top hits whose neighbors join the result
const NEIGHBOR_SHARE = 0.5; // a neighbor scores this much of the hit that reached it
const CHARS_PER_TOKEN = 4;
const FIELD_CHARS = 400; // a long note or overview is cut so one row never eats the budget
const SHOWN_HIGHLIGHTS = 3; // highlights printed per row
const LISTED = 5; // names shown per edge kind before "+n more"

const dateOf = (item: Item) => item.published ?? item.added;

/** Lowercase words with a crude stem, so "agents", "coding" and "policies" meet "agent", "code" and "policy". */
const tokenize = (text: string) =>
  (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map((word) =>
    word
      .replace(/(?<=\w{3})(ing|ed|es|s)$/, "")
      .replace(/(?<=\w{2})e$/, "")
      .replace(/y$/, "i"),
  );

/** A row one edge away, seen from this row. A line also lists the concepts and interfaces the two share. */
type Neighbor = Pick<Edge, "concepts" | "interfaces"> & {
  kind: "cites" | "cited by" | "interface" | "related";
  id: string;
};

/** `a, b, c, +2 more`: names, capped so a hub row stays short. */
const names = (ids: string[]) =>
  ids.length > LISTED ? `${ids.slice(0, LISTED).join(", ")}, +${ids.length - LISTED} more` : ids.join(", ");

const clip = (text: string) =>
  text.length > FIELD_CHARS ? `${text.slice(0, FIELD_CHARS).trimEnd()}...` : text;

/** Every highlight's quote and comment, the user's own marks on the row's artefact. */
const highlightText = (item: Item) =>
  (item.highlights ?? []).map(({ quote, comment }) => `${quote} ${comment ?? ""}`).join(" ");

/** The highlights an agent sees first: those with a comment, then the rest, a few of them, each cut short. */
function shownHighlights(item: Item) {
  const marks = [...(item.highlights ?? [])].sort((a, b) => Number(!!b.comment) - Number(!!a.comment));
  const shown = marks
    .slice(0, SHOWN_HIGHLIGHTS)
    .map(
      ({ quote, comment }) => `"${clip(quote.replace(/\s+/g, " "))}"${comment ? ` -- ${clip(comment)}` : ""}`,
    );
  const more = marks.length - shown.length;
  return shown.length ? `${shown.join(" | ")}${more > 0 ? ` | +${more} more` : ""}` : undefined;
}

/** One row as an agent reads it: who it is, what the user and agents said, where the file is, how it connects. */
function renderHit(item: Item, via: string | undefined, neighbors: Neighbor[], dir: string): string {
  const marks = item.tags.map((tag) => `#${tag}`).join(" ");
  const connected = (kind: Neighbor["kind"]) => neighbors.filter((n) => n.kind === kind).map((n) => n.id);
  // Shared names on a real edge, grouped by the name. An entity name with no cites or interface line is absent.
  const sharing = (shared: (n: Neighbor) => string[] | undefined) =>
    [...new Set(neighbors.flatMap((n) => shared(n) ?? []))].map(
      (name) => `${name} (${names(neighbors.filter((n) => shared(n)?.includes(name)).map((n) => n.id))})`,
    );
  const lines: [string, string | undefined][] = [
    ["", `${item.read ? "[x]" : "[ ]"} ${item.id}  ${dateOf(item)}${marks ? `  ${marks}` : ""}`],
    ["title", item.title],
    ["via", via && `${via} (neighbor)`],
    ["review", item.review],
    ["note", item.note && clip(item.note)],
    ["human note", item.human_note && clip(item.human_note)],
    ["overview", item.overview && clip(item.overview)],
    ["highlights", shownHighlights(item)],
    ["file", `${dir ? `${dir}/` : ""}${item.list}/${item.id}.md`],
    ["artefact", item.artefact && `${dir ? `${dir}/` : ""}${item.artefact}`],
    ["cites", names(connected("cites"))],
    ["cited by", names(connected("cited by"))],
    ["same interface", names(sharing((n) => n.interfaces))],
    ["same concept", names(sharing((n) => n.concepts))],
    ["similar topic", names(connected("related"))],
  ];
  return lines
    .filter(([, value]) => value)
    .map(([label, value]) => (label ? `  ${label}: ${value}` : value))
    .join("\n");
}

/**
 * Rank the rows of `items/` for a question and return the ones that fit the budget, best first.
 * Pure: the same rows, question and clock give the same hits.
 */
export function queryGraph(
  config: GraphConfig,
  rows: Item[],
  question: string,
  {
    budget = DEFAULT_BUDGET,
    tags = [],
    includeRejected = false,
    dir = "",
    now = new Date(),
  }: QueryOptions = {},
): Hit[] {
  const graph = buildGraph(config, rows);
  // `--tag` narrows the graph itself, so a neighbor outside the tag never joins the result.
  const kept = new Map(
    rows
      .filter(
        (item) =>
          item.list === "items" &&
          (includeRejected || item.review !== "rejected") &&
          tags.every((tag) => item.tags.includes(tag)),
      )
      .map((item) => [item.id, item]),
  );

  // Each row's weighted term counts, and its weighted length.
  const docs = [...kept.values()].map((item) => {
    const parts: Record<keyof typeof WEIGHTS, string> = {
      title: item.title,
      tags: item.tags.join(" "),
      entities: item.entities.join(" "),
      note: item.note,
      human_note: item.human_note ?? "",
      overview: item.overview,
      highlights: highlightText(item),
      // The overview is also in the body; it counts once, at its own weight.
      body: item.overview ? item.body.replace(item.overview, "") : item.body,
    };
    const counts = new Map<string, number>();
    let length = 0;
    for (const [part, weight] of Object.entries(WEIGHTS))
      for (const term of tokenize(parts[part as keyof typeof WEIGHTS])) {
        counts.set(term, (counts.get(term) ?? 0) + weight);
        length += weight;
      }
    return { item, counts, length };
  });
  const average = docs.reduce((sum, doc) => sum + doc.length, 0) / (docs.length || 1);

  const queryTerms = [...new Set(tokenize(question))];
  const idf = new Map(
    queryTerms.map((term) => {
      const holders = docs.filter((doc) => doc.counts.has(term)).length;
      return [term, Math.log(1 + (docs.length - holders + 0.5) / (holders + 0.5))];
    }),
  );

  const frontier = new Set(graph.frontier);
  const scores = new Map<string, number>();
  for (const { item, counts, length } of docs) {
    let score = 0;
    for (const term of queryTerms) {
      const tf = counts.get(term) ?? 0;
      if (tf > 0)
        score += ((idf.get(term) ?? 0) * (tf * (K1 + 1))) / (tf + K1 * (1 - B + (B * length) / average));
    }
    if (score === 0) continue;
    // Newer work counts for more, and nothing is faded away entirely.
    const ageDays = Math.max(0, (now.getTime() - Date.parse(dateOf(item))) / 86_400_000) || 0;
    const fade = Math.max(FLOOR, 0.5 ** (ageDays / config.half_life_days));
    scores.set(item.id, score * fade * (frontier.has(item.id) ? FRONTIER_BOOST : 1));
  }

  // Each edge read from both ends, so a row knows what it cites, what cites it, and who shares its names.
  const neighbors = new Map<string, Neighbor[]>();
  const connect = (id: string, neighbor: Neighbor) => {
    if (!neighbors.has(id)) neighbors.set(id, []);
    neighbors.get(id)?.push(neighbor);
  };
  const shared = ({ concepts, interfaces }: Edge) => ({ concepts, interfaces });
  for (const edge of graph.edges)
    if (edge.kind === "cites") {
      connect(edge.from, { ...shared(edge), kind: "cites", id: edge.to });
      connect(edge.to, { ...shared(edge), kind: "cited by", id: edge.from });
    } else {
      connect(edge.from, { ...shared(edge), kind: edge.kind, id: edge.to });
      connect(edge.to, { ...shared(edge), kind: edge.kind, id: edge.from });
    }

  // Best first; rows a person rejected (when asked for) sink below every other row.
  const rejected = (id: string) => Number(kept.get(id)?.review === "rejected");
  const ranked = (entries: [string, number][]) =>
    entries.sort(([idA, a], [idB, b]) => rejected(idA) - rejected(idB) || b - a || idA.localeCompare(idB));
  const seeds = ranked([...scores]).slice(0, SEEDS);

  // One hop out from the top hits: a neighbor takes half its hit's score, unless it scored higher itself.
  const via = new Map<string, string>();
  for (const [seed, score] of seeds)
    for (const { id } of neighbors.get(seed) ?? []) {
      if (!kept.has(id) || (scores.get(id) ?? 0) >= score * NEIGHBOR_SHARE) continue;
      scores.set(id, score * NEIGHBOR_SHARE);
      via.set(id, seed);
    }

  // Print rows until the budget is spent. Rows are printed a blank line apart, which counts too.
  const hits: Hit[] = [];
  let used = 0;
  for (const [id, score] of ranked([...scores])) {
    const text = renderHit(kept.get(id) as Item, via.get(id), neighbors.get(id) ?? [], dir);
    used += text.length + 2;
    if (used - 2 > budget * CHARS_PER_TOKEN) break;
    hits.push({ id, score, via: via.get(id), text });
  }
  return hits;
}
