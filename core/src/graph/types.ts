import type { Annotation } from "@lilac/artefact-viewer";

/** Data shapes of a graph: rows (nodes), the edges derived from them, and the graph.toml settings. */

/** Which list a row is in. On disk this is the folder, never a field. */
export type List = "backlog" | "items" | "archive";

export const LISTS: readonly List[] = ["items", "backlog", "archive"];

/** One reading-list row. On disk it is one Markdown file: frontmatter is the columns, the body is prose. */
export type Item = {
  id: string; // file name without .md
  list: List;
  title: string;
  kind: string; // paper, post, video, repo, thread, site, doc, other. Guessed from the first link
  links: string[]; // first is primary. Identity derives from these
  added: string; // YYYY-MM-DD, when it entered this graph
  published?: string; // when the work appeared. Time and frontier use it, falling back to added
  read: boolean;
  tags: string[]; // confirmed by the user. The first sets the color and lane
  suggested_tags: string[]; // proposed by an agent. `tag confirm` moves one into tags
  entities: string[]; // concepts the item is about: benchmarks, models, methods, labs
  interfaces: string[]; // APIs, file formats or protocols the item exposes or uses: MCP, Gym API
  cites: string[]; // ids this item builds on. Directed, newer to older
  related: string[]; // ids, undirected, set by hand or by an agent
  // Links the platform found by itself (OpenAlex citations, rows close in meaning). Read-only: never a column we write.
  auto_cites?: string[];
  auto_related?: string[];
  authors?: string[];
  meta?: Record<string, string | number | string[]>; // for agents and fetchers: openalex id, topic, field. Not a table column
  from?: string; // who added it: me, notion, slack:#reading, hook:feeds
  linked?: string; // date the citation scan ran for this row
  note: string; // the user's own notes: the text before the first heading
  body: string; // the rest, kept byte for byte. Holds the `## Overview`, `## Abstract` and `## Digest` sections
  overview: string; // the agent's short summary: the `## Overview` section of the body, without its heading
  abstract: string; // the paper's own abstract: the `## Abstract` section, without its heading
  digest: string; // what an agent wrote of the row for the next reader: the `## Digest` section, without its heading
  // A person's quality control, set on the site. Agents read these and never write them.
  review?: "accepted" | "rejected"; // absent = not reviewed yet
  human_note?: string; // the person's own take on the source: authoritative
  human_edited?: string[]; // AI fields a person rewrote (`summary` = the overview, `digest`): leave them as they are
  ai_original?: Record<string, string>; // the AI's text, kept once at the first human edit
  // Read from `artefacts/<id>.html` when the row has one. Never a column: the file is the truth.
  artefact?: string; // the file's path inside the graph folder
  highlights?: Highlight[]; // what the user marked in it, with their comments
  original?: { path: string; type: string; bytes: number }; // a file an agent or the user added: the row is that file
  pdf?: true; // the database holds a source PDF for this row. `lilac graph pdf <id>` downloads it
};

/** A person's highlight (with an optional comment) in a row's artefact. Page marks never reach the graph. */
export type Highlight = Extract<Annotation, { kind: "highlight" }>;

/** What a caller supplies to create or update a row. Only the links are required. */
export type ItemDraft = Pick<Item, "links"> & Partial<Omit<Item, "id" | "links">>;

/**
 * Edges are derived from rows when the graph is built, one per pair of rows. The kind is the strongest
 * link the pair has: a citation, a shared interface, else a similar topic (the loosest). A shared entity
 * name is not a kind. It can label a cites or interface line.
 */
export type Edge = {
  kind: "cites" | "interface" | "related";
  from: string; // the citing row for `cites`; the smaller id otherwise
  to: string;
  auto?: boolean; // the platform found it, not a person or an agent
  concepts?: string[]; // entity names both rows share, on a cites or interface line. Not their own edge.
  interfaces?: string[]; // interfaces both rows name
};

/** graph.toml: one tag's color and a line about it. */
export type TagConfig = { color: string; about: string };

/** graph.toml: a cluster an agent proposed, with the evidence for it. The user confirms or dismisses it. */
export type SuggestedConfig = { reason: string; by: string };

export type GraphConfig = {
  name: string;
  about: string; // one line on what this graph means, shown to agents and in the gallery
  half_life_days: number; // how fast old rows fade in retrieval
  wikilinks: boolean; // write cites and related as [[id]], so Obsidian draws the edges
  tags: Record<string, TagConfig>; // confirmed, the user's
  suggested: Record<string, SuggestedConfig>; // proposed by agents, never mixed with tags
  dismissed: string[]; // names the user turned down, not suggested again without --force
};

/** The built graph, as exported. Built from rows on every read, never stored. */
export type GraphFile = {
  v: 1;
  name: string;
  tags: { name: string; color: string; about: string; count: number }[];
  suggested: { name: string; reason: string; count: number }[];
  items: Item[]; // the items list only, bodies cut (note and overview stay)
  edges: Edge[];
  frontier: string[]; // ids, newest first
};
