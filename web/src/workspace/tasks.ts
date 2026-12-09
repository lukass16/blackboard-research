import {
  type ResearchGraph,
  type TrackedTask,
  type TrackedTaskProposal,
  type TrackedTaskStatus,
  taskStatus,
  taskTree,
} from "@lilac/core/protocol";

export type NewProposal = Extract<TrackedTaskProposal, { type: "new" }>;
export type DoneProposal = Extract<TrackedTaskProposal, { type: "done" }>;

export type TaskRow = { task: TrackedTask; depth: number; status: TrackedTaskStatus };

/**
 * The research question a task can open as its work log: the branch `q/<research>`, once it exists.
 * The question window is unfinished, so it is offered only with Experimental on.
 */
export const workLogOf = (task: TrackedTask, graph: ResearchGraph | undefined, experimental: boolean) =>
  experimental && graph?.questions.some((entry) => entry.question.id === task.research)
    ? task.research
    : undefined;

/**
 * The table's rows, flat and in tree order. The open view holds the tasks that are not complete. The
 * archive holds the complete ones, nested as they were, and a complete task under an open parent is a root there.
 */
export function taskRows(
  tasks: readonly TrackedTask[],
  working: readonly string[],
  archive: boolean,
): TaskRow[] {
  const shown = tasks.filter((task) => Boolean(task.completedAt) === archive);
  return taskTree(shown).map(({ task, depth }) => ({ task, depth, status: taskStatus(task, working) }));
}

/** Every open task under `code`, at any depth: what "Complete these too?" lists. */
export function openBelow(tasks: readonly TrackedTask[], code: string): TrackedTask[] {
  const below = (parent: string): TrackedTask[] =>
    tasks.filter((task) => task.parent === parent).flatMap((task) => [task, ...below(task.code)]);
  return below(code).filter((task) => !task.completedAt);
}

/** The open tasks one agent is on, for the agent view. */
export function tasksOfAgent(tasks: readonly TrackedTask[], agent: string): TrackedTask[] {
  return tasks.filter((task) => !task.completedAt && task.agents.includes(agent));
}

/** Where the add form goes: after row `after` (the end of the parent's rows, or of the roots), one level below the parent. */
export function addPlace(rows: readonly TaskRow[], parent?: string): { after: number; depth: number } {
  const above = rows.findIndex((row) => row.task.code === parent);
  if (above < 0) return { after: rows.length - 1, depth: 0 };
  const depth = (rows[above]?.depth ?? 0) + 1;
  let after = above;
  while ((rows[after + 1]?.depth ?? 0) >= depth) after++;
  return { after, depth };
}

/**
 * Where each `new` proposal shows: in the open table, at the place it would land (see `addPlace`). Rows at one
 * place list the deeper proposal first, so it stays with the subtree it belongs to, then oldest first.
 */
export function proposalPlaces(
  rows: readonly TaskRow[],
  proposals: readonly TrackedTaskProposal[],
): Array<{ proposal: NewProposal; after: number; depth: number }> {
  return proposals
    .filter((proposal): proposal is NewProposal => proposal.type === "new")
    .map((proposal) => ({ proposal, ...addPlace(rows, proposal.parent) }))
    .sort((a, b) => a.after - b.after || b.depth - a.depth || a.proposal.at - b.proposal.at);
}
