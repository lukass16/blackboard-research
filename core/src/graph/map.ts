import type { Edge, GraphFile, Item } from "./types.js";

/**
 * `renderGraphMap`: a graph as a compact text picture for an agent. One block per group (a row's first
 * tag, the same lanes the timeline draws), rows newest first with their links, cut to a token budget.
 * Pure: the same graph gives the same text, and it is how an agent sees a graph without reading every row.
 */

export const MAP_BUDGET = 1500;
const CHARS_PER_TOKEN = 4;
const LISTED = 4; // ids shown per link kind before "+n more"
const UNTAGGED = "(untagged)";

const dateOf = (item: Item) => item.published ?? item.added;

// The link kinds in the order a row's line lists them, strongest first, and how each reads.
const KINDS: { kind: Edge["kind"]; words: string }[] = [
  { kind: "cites", words: "cites" },
  { kind: "interface", words: "same interface" },
  { kind: "related", words: "similar topic" },
];

const listed = (ids: string[]) =>
  ids.length > LISTED ? `${ids.slice(0, LISTED).join(", ")}, +${ids.length - LISTED} more` : ids.join(", ");

export function renderGraphMap(graph: GraphFile, { budget = MAP_BUDGET }: { budget?: number } = {}): string {
  const frontier = new Set(graph.frontier);

  // What each row cites and what it shares an interface or a topic with, read from the built graph so both
  // ends agree. A cite is one-way; the other kinds read the same from either row.
  const linked = new Map<Edge["kind"], Map<string, string[]>>(KINDS.map(({ kind }) => [kind, new Map()]));
  const link = (kind: Edge["kind"], id: string, other: string) =>
    linked.get(kind)?.set(id, [...(linked.get(kind)?.get(id) ?? []), other]);
  for (const edge of graph.edges) {
    link(edge.kind, edge.from, edge.to);
    if (edge.kind !== "cites") link(edge.kind, edge.to, edge.from);
  }

  const groups = new Map<string, Item[]>();
  for (const item of graph.items) {
    const name = item.tags[0] ?? UNTAGGED;
    groups.set(name, [...(groups.get(name) ?? []), item]);
  }
  // Fuller groups first, untagged last, like the timeline's lanes.
  const order = [...groups.keys()].sort(
    (a, b) =>
      Number(a === UNTAGGED) - Number(b === UNTAGGED) ||
      (groups.get(b)?.length ?? 0) - (groups.get(a)?.length ?? 0) ||
      a.localeCompare(b),
  );

  const line = (item: Item) => {
    const parts = [
      `${item.read ? "[x]" : "[ ]"} ${dateOf(item)} ${item.id}  ${item.title}${item.review ? `  [${item.review}]` : ""}${frontier.has(item.id) ? "  *frontier" : ""}`,
      ...KINDS.map(({ kind, words }) => {
        const ids = linked.get(kind)?.get(item.id) ?? [];
        return ids.length > 0 && `${words} ${listed(ids)}`;
      }),
    ];
    return `  ${parts.filter(Boolean).join(" | ")}`;
  };

  const header = [
    `${graph.name}: ${graph.items.length} rows in ${order.length} groups. [x] read, *frontier: nothing cites it yet. [accepted] and [rejected] are a person's verdict.`,
    ...(graph.items.length ? [] : ["No rows yet."]),
  ];
  const blocks = order.map((name) => ({
    title: `## ${name} (${groups.get(name)?.length})`,
    rows: [...(groups.get(name) ?? [])].sort(
      (a, b) => dateOf(b).localeCompare(dateOf(a)) || a.id.localeCompare(b.id),
    ),
    shown: 0,
  }));

  // Fill the budget one row per group at a time, newest first, so no group is starved by a big one.
  let used = [...header, ...blocks.map((block) => block.title)].join("\n").length;
  const limit = budget * CHARS_PER_TOKEN;
  for (let full = false; !full; ) {
    full = true;
    for (const block of blocks) {
      const next = block.rows[block.shown];
      if (!next) continue;
      const cost = line(next).length + 1;
      if (used + cost > limit) continue;
      used += cost;
      block.shown++;
      full = false;
    }
  }

  return [
    ...header,
    ...blocks.flatMap((block) => [
      block.title,
      ...block.rows.slice(0, block.shown).map(line),
      ...(block.shown < block.rows.length ? [`  ... ${block.rows.length - block.shown} older rows`] : []),
    ]),
  ].join("\n");
}
