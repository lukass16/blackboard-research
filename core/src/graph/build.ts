import type { Edge, GraphConfig, GraphFile, Item } from "./types.js";

/** The row's date for time order: when the work appeared, else when it was added. */
const dateOf = (item: Item) => item.published ?? item.added;

/** Rows grouped by a name each holds (a tag, a suggestion, a concept), keyed case-insensitively. */
export function groupBy(items: Item[], names: (item: Item) => string[]) {
  const groups = new Map<string, { name: string; ids: string[] }>();
  for (const item of items)
    for (const name of new Set(names(item))) {
      const group = groups.get(name.toLowerCase()) ?? { name, ids: [] };
      // Two spellings of one name in a row count once.
      if (group.ids.at(-1) !== item.id) group.ids.push(item.id);
      groups.set(name.toLowerCase(), group);
    }
  return groups;
}

// A name more rows than this share (PyTorch, Transformer) says nothing specific about a pair, so it links nothing.
const MAX_SHARERS = 6;

/** The interfaces a row names: its column, plus the digest's `- interface:` fact ("Python API, CLI and MCP"). */
const interfacesOf = (item: Item) => [
  ...item.interfaces,
  ...(/^- interface:\s*(.+)$/im.exec(item.digest)?.[1] ?? "")
    .split(/[,;]|\band\b/)
    .map((name) => name.trim().replace(/^(an?|the)\s+/i, ""))
    // A long phrase is prose, not a name.
    .filter((name) => name && name.length <= 40),
];

/** Both ids of a pair in one fixed order, so a pair has one key and one direction however it was found. */
const pairOf = (a: string, b: string) => [a, b].sort() as [string, string];

/**
 * The graph as one value, built from rows on every read. Nodes are the rows of `items/`. A pair of rows gets
 * one edge, of its strongest kind: `cites` (as written, plus the platform's `auto_cites`), a shared
 * interface, else a similar topic (`related`, plus `auto_related`). A shared entity name labels a cites or
 * interface line. It does not make an edge. Nothing is stored.
 */
export function buildGraph(config: GraphConfig, all: Item[]): GraphFile {
  const items = all.filter((item) => item.list === "items").sort((a, b) => a.id.localeCompare(b.id));
  const ids = new Set(items.map((item) => item.id));

  // The platform's own links count like the user's and agents', so a paper it linked is not drawn alone.
  // A person's or agent's link goes first, so a pair both name is drawn as theirs.
  const edges: Edge[] = [];
  const cites = new Set<string>();
  for (const auto of [false, true])
    for (const item of items)
      for (const to of auto ? (item.auto_cites ?? []) : item.cites) {
        if (!ids.has(to) || to === item.id || cites.has(`${item.id}\n${to}`)) continue;
        cites.add(`${item.id}\n${to}`);
        edges.push({ kind: "cites", from: item.id, to, ...(auto && { auto }) });
      }

  // Names two or more rows share. A citation or a shared interface carries them. An entity name alone links nothing.
  const shared = new Map<string, { concepts: string[]; interfaces: string[] }>();
  for (const [field, names] of [
    ["concepts", (item: Item) => item.entities],
    ["interfaces", interfacesOf],
  ] as const)
    for (const { name, ids: holders } of groupBy(items, names).values()) {
      if (holders.length > MAX_SHARERS) continue;
      for (const [i, a] of holders.entries())
        for (const b of holders.slice(i + 1)) {
          const key = pairOf(a, b).join("\n");
          const found = shared.get(key) ?? { concepts: [], interfaces: [] };
          found[field].push(name);
          shared.set(key, found);
        }
    }
  const citations = new Map(edges.map((edge) => [pairOf(edge.from, edge.to).join("\n"), edge]));
  for (const [key, { concepts, interfaces }] of shared) {
    const named = { ...(concepts.length > 0 && { concepts }), ...(interfaces.length > 0 && { interfaces }) };
    const citation = citations.get(key);
    if (citation) Object.assign(citation, named);
    else if (interfaces.length > 0) {
      const [from, to] = key.split("\n") as [string, string];
      edges.push({ kind: "interface", from, to, ...named });
    }
  }

  // Similar topic, the loosest link: only for pairs nothing stronger joins, one edge however many rows wrote it.
  // Listed first, so a view that draws edges in order puts the stronger lines on top.
  const similar: Edge[] = [];
  const joined = new Set(edges.map((edge) => pairOf(edge.from, edge.to).join("\n")));
  for (const auto of [false, true])
    for (const item of items)
      for (const other of auto ? (item.auto_related ?? []) : item.related) {
        const [from, to] = pairOf(item.id, other);
        if (!ids.has(other) || other === item.id || joined.has(`${from}\n${to}`)) continue;
        joined.add(`${from}\n${to}`);
        similar.push({ kind: "related", from, to, ...(auto && { auto }) });
      }
  edges.unshift(...similar);

  const tagged = groupBy(items, (item) => item.tags);
  const suggested = groupBy(items, (item) => item.suggested_tags);
  const tagNames = new Set([...Object.keys(config.tags), ...[...tagged.values()].map((tag) => tag.name)]);
  const suggestedNames = new Set([
    ...Object.keys(config.suggested),
    ...[...suggested.values()].map((tag) => tag.name),
  ]);

  const cited = new Set(edges.flatMap((edge) => (edge.kind === "cites" ? [edge.to] : [])));
  return {
    v: 1,
    name: config.name,
    tags: [...tagNames].map((name) => ({
      name,
      color: config.tags[name]?.color ?? "",
      about: config.tags[name]?.about ?? "",
      count: tagged.get(name.toLowerCase())?.ids.length ?? 0,
    })),
    suggested: [...suggestedNames].map((name) => ({
      name,
      reason: config.suggested[name]?.reason ?? "",
      count: suggested.get(name.toLowerCase())?.ids.length ?? 0,
    })),
    items: items.map((item) => ({ ...item, body: "" })),
    edges,
    // The frontier: rows nothing in the graph cites, newest first.
    frontier: items
      .filter((item) => !cited.has(item.id))
      .sort((a, b) => dateOf(b).localeCompare(dateOf(a)) || a.id.localeCompare(b.id))
      .map((item) => item.id),
  };
}
