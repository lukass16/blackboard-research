import path from "node:path";
import { assignedGraphRef, openAssignedGraph } from "../profiles/graphs.js";
import { type AssignedGraph, type ChannelMessage, graphLabel, type Methods } from "../protocol.js";
import { buildGraph } from "./build.js";
import type { openGraphs } from "./clones.js";
import { describe, runGraphCommand } from "./command.js";
import { renderGraphMap } from "./map.js";
import type { Services } from "./metadata.js";
import { DEFAULT_BUDGET, queryGraph } from "./query.js";

/** The most rows one card rings: it is a glance, not a list. */
const SHOWN_ROWS = 12;

type Method =
  | "graphs/assigned"
  | "graphs/query"
  | "graphs/row"
  | "graphs/map"
  | "graphs/show"
  | "graphs/add"
  | "graphs/annotate";
type Handlers = { [M in Method]: (params: Methods[M]["params"]) => Promise<Methods[M]["result"]> };

/**
 * The graph methods an agent's tools call. Each names the caller and opens a graph only through
 * `openAssignedGraph`, so an agent works in its own graphs and no others. A write runs the CLI's own
 * command with a fixed set of flags, so the add flow stays one code path and an agent can never write
 * a note, a tag or a mark: those flags are never passed.
 */
export function agentGraphHandlers(
  root: string,
  graphs: Pick<ReturnType<typeof openGraphs>, "open">,
  assignedTo: (agent: string) => Promise<string[]>,
  services: Services,
  // Post the graph view in the chat as the agent.
  show: (agent: string, text: string, graph: NonNullable<ChannelMessage["graph"]>) => void,
): Handlers {
  const open = async (agent: string, graph?: string) =>
    openAssignedGraph(graphs, await assignedTo(agent), graph);
  // A budget that is not a positive number falls back to the default.
  const tokens = (budget?: number) => (budget && budget > 0 ? Math.floor(budget) : undefined);

  // Run one CLI command on a graph the agent owns, and say what it said. A failure is the agent's to read.
  const run = async (graph: string | undefined, agent: string, argv: string[]) => {
    const { dir } = await open(agent, graph);
    const { code, output } = await runGraphCommand([...argv, "--graph", dir], root, services);
    if (code !== 0) throw new Error(output);
    return output;
  };
  // Entities, interfaces and related rows are only ever added: a leading `-` would remove one the user set.
  const additions = (name: string, values: string[] = []) => {
    if (values.some((value) => value.trim().startsWith("-")))
      throw new Error(`${name} only adds. Leave out anything that starts with "-".`);
    return values;
  };

  return {
    // What the tools list needs (does this agent get graph tools?) and what list_graphs adds per graph.
    "graphs/assigned": async ({ agent }) =>
      Promise.all(
        (await assignedTo(agent)).map(async (name): Promise<AssignedGraph> => {
          const graph = await openAssignedGraph(graphs, [name], name);
          return {
            name,
            groups: [...new Set(graph.list("items").flatMap((item) => item.tags.slice(0, 1)))],
          };
        }),
      ),

    "graphs/query": async ({ agent, question, graph, tag, budget }) => {
      const picked = await open(agent, graph);
      const hits = queryGraph(picked.config, picked.list(), question, {
        budget: tokens(budget) ?? DEFAULT_BUDGET,
        tags: tag ? [tag] : [],
        // Rows name their files relative to the project, so the agent can open one directly.
        dir: path.relative(root, picked.dir) || ".",
      });
      return { text: hits.map((hit) => hit.text).join("\n\n") || "No rows match." };
    },

    "graphs/row": async ({ agent, graph, id }) => ({
      text: describe((await open(agent, graph)).resolve(id)),
    }),

    "graphs/map": async ({ agent, graph, tag, budget }) => {
      const picked = await open(agent, graph);
      const rows = picked.list().filter((item) => !tag || item.tags.includes(tag));
      return { text: renderGraphMap(buildGraph(picked.config, rows), { budget: tokens(budget) }) };
    },

    "graphs/show": async ({ agent, graph, rows = [], note }) => {
      const ref = assignedGraphRef(await assignedTo(agent), graph);
      const opened = await graphs.open(ref);
      // Ids are checked and expanded to full ids, so a card never points at a row that is not there.
      const ids = [...new Set(rows.map((id) => opened.resolve(id).id))];
      if (ids.length > SHOWN_ROWS) throw new Error(`Point at most ${SHOWN_ROWS} rows.`);
      show(agent, note?.trim() || `${ids.length ? "Rows" : "The graph"} in ${graphLabel(ref)}.`, {
        name: ref,
        rows: ids,
      });
      return { text: "Shown in the chat. Add nothing about the picture; say what it means, if anything." };
    },

    "graphs/add": async ({ agent, graph, url, entities, interfaces, related, backlog }) => ({
      text: await run(graph, agent, [
        "add",
        url,
        // The row says who found it, so the user can tell an agent's rows from their own.
        `--from=${agent}`,
        ...(backlog ? ["--backlog"] : []),
        ...additions("entities", entities).map((entity) => `--entity=${entity}`),
        ...additions("interfaces", interfaces).map((name) => `--interface=${name}`),
        ...additions("related", related).map((id) => `--relate=${id}`),
      ]),
    }),

    "graphs/annotate": async ({
      agent,
      graph,
      id,
      entities,
      interfaces,
      related,
      abstract,
      overview,
      digest,
      suggestTag,
      reason,
    }) => {
      const set = [
        ...additions("entities", entities).map((entity) => `--entity=${entity}`),
        ...additions("interfaces", interfaces).map((name) => `--interface=${name}`),
        ...additions("related", related).map((other) => `--relate=${other}`),
        ...(abstract === undefined ? [] : [`--abstract=${abstract}`]),
        ...(overview === undefined ? [] : [`--overview=${overview}`]),
        // `=` keeps a digest's leading "- kind:" from reading as a flag.
        ...(digest === undefined ? [] : [`--digest=${digest}`]),
      ];
      if (!set.length && !suggestTag) throw new Error("Nothing to change.");
      const lines = set.length ? [await run(graph, agent, ["set", id, ...set])] : [];
      // A tag is only ever suggested: the user confirms it.
      if (suggestTag)
        lines.push(
          await run(graph, agent, [
            "tag",
            "suggest",
            suggestTag,
            id,
            `--reason=${reason ?? ""}`,
            `--from=${agent}`,
          ]),
        );
      return { text: lines.join("\n") };
    },
  };
}
