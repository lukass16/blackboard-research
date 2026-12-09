import type { CoreCall, Tool } from "../research/mcp.js";

/**
 * The graph tools, served by the same `lilac` MCP server as the research tools. They forward to the core,
 * which opens only the graphs the calling agent was given. The agent comes from the server's
 * `LILAC_AGENT`, never from an argument, so no call can read as someone else. Only an agent with a graph
 * gets them. The writes add facts to a row; they never reach the user's note, tags or marks.
 */

const text = { type: "string" };
const names = { type: "array", items: text };
const graph = {
  type: "string",
  description: "A graph from list_graphs that is yours. Optional when you have only one.",
};

export const GRAPH_TOOLS: Tool[] = [
  {
    name: "map_graph",
    description:
      "A graph at a glance: its rows by group (first tag), newest first, each with its date, id, title, whether it is read, what it cites, and what shares an interface with it or has a similar topic. A * marks the frontier, rows nothing cites yet. Start here, then query_graph or read_graph_row. Older rows fold into a count when `budget` (tokens, default 1500) runs out; narrow with `tag`.",
    inputSchema: {
      type: "object",
      properties: { graph, tag: text, budget: { type: "number" } },
      required: [],
    },
  },
  {
    name: "query_graph",
    description:
      "Search your graphs for the rows that answer a question. Rows come ranked, with their neighbors, as much as `budget` tokens (default 2000) allows. Give `graph` for one graph, or leave it out to search the only one you have. Narrow with `tag`. A row shows a person's `review` and `human note`: prefer accepted rows and trust the note. Rows a person rejected are left out.",
    inputSchema: {
      type: "object",
      properties: { question: text, graph, tag: text, budget: { type: "number" } },
      required: ["question"],
    },
  },
  {
    name: "read_graph_row",
    description:
      "One row in full: every filled field (a person's `review`, `human note` and which AI texts they rewrote come first: treat them as authoritative), its note, abstract, overview, digest, and the highlights and comments the user wrote on its artefact. `id` is a row id from map_graph or query_graph.",
    inputSchema: { type: "object", properties: { graph, id: text }, required: ["id"] },
  },
  {
    name: "show_graph",
    description:
      "Post a graph view in the chat: a small timeline card in your color. `rows` are ids (from map_graph or query_graph, at most 12) you want the user to look at: they are ringed and the rest dimmed, and a click opens the Knowledge window on them. `note` is the line above the card. Use it to point, not to list: say in the note what the rows show.",
    inputSchema: {
      type: "object",
      properties: { graph, rows: names, note: text },
      required: [],
    },
  },
  {
    name: "add_to_graph",
    description: [
      "Add a link (a paper, a post, a repo) to one of your graphs. Its title, authors, date and abstract are fetched, and its citations are linked, as it arrives. A link already there is left alone.",
      "`entities` are the methods, datasets and concepts it names. They label a line. They do not make one. `interfaces` are the APIs, file formats or protocols it exposes or uses (MCP, Gym API). Reuse interface names the graph has, spelled the same, so rows connect. `related` are ids of rows it builds on or competes with.",
      "`backlog` puts it in the backlog for the user to promote, instead of the graph. The row records you as its finder. You cannot write a note or tags: the user's.",
    ].join(" "),
    inputSchema: {
      type: "object",
      properties: {
        graph,
        url: text,
        entities: names,
        interfaces: names,
        related: names,
        backlog: { type: "boolean" },
      },
      required: ["url"],
    },
  },
  {
    name: "annotate_graph_row",
    description: [
      "Leave a row better for the next reader. `entities`, `interfaces` and `related` are added, never removed. `abstract` is the paper's real abstract, copied as published. `overview` is two or three plain sentences, only when no abstract exists.",
      "`digest` is the row's `## Digest` section as Markdown (a `- kind:` and a `- gist:` line, facts, then a table per `### Heading`); it replaces any earlier digest. read_graph_row returns it.",
      "`suggest_tag` proposes a cluster name with `reason`, the evidence (shared entities, rows that cite each other); the user decides whether it becomes a tag.",
      "You cannot write notes, tags, read marks or highlights: those are the user's. Text a person rewrote is refused: leave it.",
    ].join(" "),
    inputSchema: {
      type: "object",
      properties: {
        graph,
        id: text,
        entities: names,
        interfaces: names,
        related: names,
        abstract: text,
        overview: text,
        digest: text,
        suggest_tag: text,
        reason: text,
      },
      required: ["id"],
    },
  },
];

/** The result for a graph tool, or `undefined` if `name` is not one. `agent` is the calling member. */
export async function callGraphTool(
  name: string,
  args: Record<string, unknown>,
  call: CoreCall,
  agent?: string,
) {
  if (!GRAPH_TOOLS.some((tool) => tool.name === name)) return undefined;
  if (!agent) throw new Error(`${name} is only for channel members`);
  const optional = (key: string) => (typeof args[key] === "string" ? args[key] : undefined);
  const budget = typeof args.budget === "number" ? args.budget : undefined;
  const shared = { agent, graph: optional("graph") };
  const need = (key: string) => {
    const value = optional(key);
    if (!value?.trim()) throw new Error(`Need a ${key}`);
    return value;
  };
  const list = (key: string) => (Array.isArray(args[key]) ? args[key].map(String) : undefined);
  const writes = {
    ...shared,
    entities: list("entities"),
    interfaces: list("interfaces"),
    related: list("related"),
  };
  const tools = {
    map_graph: () => call("graphs/map", { ...shared, tag: optional("tag"), budget }),
    query_graph: () =>
      call("graphs/query", { ...shared, question: need("question"), tag: optional("tag"), budget }),
    read_graph_row: () => call("graphs/row", { ...shared, id: need("id") }),
    show_graph: () => call("graphs/show", { ...shared, rows: list("rows"), note: optional("note") }),
    add_to_graph: () => call("graphs/add", { ...writes, url: need("url"), backlog: args.backlog === true }),
    annotate_graph_row: () => {
      if (optional("suggest_tag") && !optional("reason")?.trim())
        throw new Error("A suggested tag needs a reason: the evidence for the cluster.");
      return call("graphs/annotate", {
        ...writes,
        id: need("id"),
        abstract: optional("abstract"),
        overview: optional("overview"),
        digest: optional("digest"),
        suggestTag: optional("suggest_tag"),
        reason: optional("reason"),
      });
    },
  };
  return ((await tools[name as keyof typeof tools]()) as { text: string }).text;
}
