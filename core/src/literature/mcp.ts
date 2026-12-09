import type { CoreCall, Tool } from "../research/mcp.js";

/**
 * The literature tools, served by the same `lilac` MCP server as the research tools.
 * Each call goes to the core, which makes the web requests and adds the papers to a graph.
 * An agent cites only what these tools cached, so it cannot invent a reference.
 */

/** Shown to the agent with the research guidance. */
export const LITERATURE_GUIDANCE = [
  "For papers use search_papers, then add_source with a ref from the results; do not use web search or invent citations.",
  "Cite in notes and findings as {cite}`id` with an id from list_sources or add_source.",
  "An id that is not cached is refused. Papers are rows of the library graph, or of another graph you were given.",
].join(" ");

const text = { type: "string" };

export const LITERATURE_TOOLS: Tool[] = [
  {
    name: "search_papers",
    description: [
      "Search arXiv, OpenAlex, and the user's Zotero library for papers.",
      "Returns refs to pass to add_source. `backend` (arxiv, openalex, zotero) narrows the search.",
      "A backend that is unavailable is listed under `skipped`.",
    ].join(" "),
    inputSchema: { type: "object", properties: { query: text, backend: text }, required: ["query"] },
  },
  {
    name: "add_source",
    description:
      "Fetch a paper and add it to a graph so it can be cited. `ref` comes from search_papers (arxiv:<id>, openalex:<id>, zotero:<key>) or is doi:<doi>. `graph` is the graph to add it to: leave it out for the shared library, or name one you were given. Returns its source `id`.",
    inputSchema: { type: "object", properties: { ref: text, graph: text }, required: ["ref"] },
  },
  {
    name: "import_bibtex",
    description:
      "Add every entry of a .bib file in the project (path relative to the project) to a graph, the shared library unless you name one with `graph`. Use when a paper is in neither arXiv nor Zotero.",
    inputSchema: { type: "object", properties: { path: text, graph: text }, required: ["path"] },
  },
  {
    name: "list_sources",
    description:
      "Papers in the graphs you may use (the library and any you were given): id, title, authors, year. These are the ids you may cite.",
    inputSchema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "cite",
    description:
      "Check that every id is cached, and return the citation to paste, {cite}`id`. An unknown id is refused.",
    inputSchema: {
      type: "object",
      properties: { ids: { type: "array", items: { type: "string" } } },
      required: ["ids"],
    },
  },
];

/** The result for a literature tool, or `undefined` if `name` is not one of them. */
export async function callLiteratureTool(
  name: string,
  args: Record<string, unknown>,
  call: CoreCall,
  agent?: string,
) {
  // The calling member's graphs decide what it may list, cite and add to.
  const caller = agent ? { agent } : {};
  const graph = typeof args.graph === "string" && args.graph ? { graph: args.graph } : {};
  const need = (key: string) => {
    const value = args[key];
    if (typeof value !== "string" || !value.trim()) throw new Error(`Need a ${key}`);
    return value;
  };
  if (name === "search_papers") {
    const backend = typeof args.backend === "string" && args.backend ? args.backend : undefined;
    return call("literature/search", { query: need("query"), backend });
  }
  if (name === "add_source")
    return slim(await call("literature/add", { ref: need("ref"), ...graph, ...caller }));
  if (name === "import_bibtex")
    return call("literature/importBibtex", { path: need("path"), ...graph, ...caller });
  if (name === "list_sources") {
    const sources = (await call("sources/list", agent ? caller : undefined)) as Array<
      Record<string, unknown>
    >;
    return sources.map(({ id, title, authors, year }) => ({ id, title, authors, year }));
  }
  if (name === "cite") {
    if (!Array.isArray(args.ids) || args.ids.some((id) => typeof id !== "string")) {
      throw new Error("ids is a list of source ids");
    }
    return call("sources/cite", { ids: args.ids, ...caller });
  }
  return undefined;
}

/** The agent needs the id and whether it was new; the abstract stays in the project. */
function slim(result: unknown) {
  const { source, added } = result as {
    source: { id: string; title: string; year?: number };
    added: boolean;
  };
  return { id: source.id, title: source.title, year: source.year, added };
}
