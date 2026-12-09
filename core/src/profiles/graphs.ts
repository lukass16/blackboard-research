import path from "node:path";
import { GRAPHS_DIR, type Graph, LIBRARY } from "../graph/store.js";
import { appConfigDir } from "../models/keys.js";
import { graphLabel, isPersonalGraph, type TrackedTask } from "../protocol.js";
import { readSkill } from "../skills/library.js";

// A graph ref: one folder name, optionally `personal:` (the user's own graph). No separators, no leading dot.
const GRAPH_REF = /^(personal:)?[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** Drop duplicates, keep order. A ref is one folder name, so a path or odd name throws. */
export function normalizeGraphs(names: readonly string[]): string[] {
  for (const name of names)
    if (!GRAPH_REF.test(name)) throw new Error(`graph "${name}" must be a graph name, not a path`);
  return [...new Set(names)];
}

/** The folder of a graph ref: a project graph under `.lilac/graphs/`, or a personal one in the app's config. */
export function graphDir(root: string, ref: string): string {
  return isPersonalGraph(ref)
    ? path.join(appConfigDir(), "graphs", graphLabel(ref))
    : path.join(root, GRAPHS_DIR, ref);
}

/** The graphs an agent may read and add to: the ones on its profile, and the shared library. Any other is refused. A caller that names no agent is the person, who is not limited. */
export function graphsFor(assigned: readonly string[]): string[] {
  return [...new Set([...assigned, LIBRARY])];
}

/** The graphs handed to `agent` by the open tasks it is on. They leave its reach when it leaves a task or the task completes. */
export const graphsOnTasks = (tasks: readonly TrackedTask[], agent: string): string[] =>
  tasks
    .filter((task) => !task.completedAt && task.agents.includes(agent))
    .flatMap((task) => task.graphs ?? []);

/** The graph a member asked for, or a refusal that lists the graphs it may use. */
export function checkGraphReach(graph: string, reach: readonly string[]): string {
  const [name = ""] = normalizeGraphs([graph]);
  if (!reach.includes(name))
    throw new Error(`${name} is not one of your graphs. You may use: ${reach.join(", ")}.`);
  return name;
}

/**
 * The graph an agent's tool means, as a ref it may use. `assigned` is every graph the agent was given (its
 * profile's and its open tasks'). A name outside it is refused, and the refusal lists the agent's own graphs.
 * Without a name, a sole graph is the answer. A personal graph may be named by its label.
 */
export function assignedGraphRef(assigned: readonly string[], name?: string): string {
  if (name === undefined && assigned.length !== 1)
    throw new Error(`Name the graph. You may use: ${assigned.join(", ") || "none"}.`);
  const wanted = name ?? assigned[0] ?? "";
  return checkGraphReach(
    assigned.find((each) => each === wanted || graphLabel(each) === wanted) ?? wanted,
    assigned,
  );
}

/** The one door to a graph for an agent's tools: `assignedGraphRef`, opened. */
export async function openAssignedGraph(
  graphs: { open(ref: string): Promise<Graph> },
  assigned: readonly string[],
  name?: string,
) {
  return graphs.open(assignedGraphRef(assigned, name));
}

/**
 * Prompt text for the graphs one agent owns: which to use, how to address each, and the graph skill.
 * A profile with no graphs adds nothing, so every other agent is told nothing about any graph.
 */
export async function assignedGraphText(root: string, names: readonly string[], appDir?: string) {
  if (names.length === 0) return "";
  const skill = await readSkill(root, "project", "graph", appDir).catch(() => undefined);
  const list = names.map(
    (ref) =>
      `- \`${graphLabel(ref)}\`: read with \`map_graph\`; write with \`add_to_graph\` and \`annotate_graph_row\`.`,
  );
  return [
    `# Your knowledge graphs\n\nThese reading graphs are assigned to you. Use your graph tools (list_graphs, map_graph, query_graph, read_graph_row, add_to_graph, annotate_graph_row); the guide below describes the same work as CLI commands, which you do not need. Do not read, query or edit any other graph in this project.\n\n${list.join("\n")}`,
    skill?.text ?? "",
  ]
    .filter(Boolean)
    .join("\n\n");
}
