import type { TrackedTask, TrackedTaskProposal } from "../protocol.js";
import { codeFromText, isCodeword } from "./code.js";

type FirstTask = {
  code: string;
  agents?: string[];
  createdAt?: number;
  archivedAt?: number;
  history?: Array<{ at: number; activity: string; agent?: string }>;
};

/**
 * A file written before tasks had kinds and codewords, in today's shape. It is read once: the next save
 * writes today's shape. The first Tasks list was an array of `{ code, status, activity, history }`, and each
 * entry becomes a goal that keeps its code. Drafts of this file kept `items` with a code made from the whole
 * sentence, and each of those gets a codeword, as does a draft proposal, which had none. Anything else is
 * returned as it is.
 */
export function fromLegacy(parsed: unknown): unknown {
  if (Array.isArray(parsed)) return { tasks: (parsed as FirstTask[]).map(fromFirstList) };
  const items = (parsed as { items?: TrackedTask[] } | null)?.items;
  if (!Array.isArray(items)) return parsed;
  // Old code to its codeword, and every codeword made here, so no two are the same.
  const renamed = new Map<string, string>();
  const made = new Set<string>();
  const make = (text: string, kind: TrackedTask["kind"]) => {
    const code = codeFromText(
      text,
      kind,
      (other) => made.has(other) || items.some((task) => task.code === other),
    );
    made.add(code);
    return code;
  };
  for (const task of items) if (!isCodeword(task.code)) renamed.set(task.code, make(task.text, task.kind));
  const { items: _, ...rest } = parsed as { items: TrackedTask[]; proposals?: TrackedTaskProposal[] };
  const proposals = (rest.proposals ?? []).map((proposal) => {
    if (proposal.type === "done") return { ...proposal, code: renamed.get(proposal.code) ?? proposal.code };
    return {
      ...proposal,
      code: make(proposal.text, proposal.kind),
      ...(proposal.parent ? { parent: renamed.get(proposal.parent) ?? proposal.parent } : {}),
    };
  });
  // A draft question shared its code with its research branch. That name stays its work log.
  const linked = items.map((task) => (task.kind === "question" ? { research: task.code, ...task } : task));
  return { ...rest, tasks: renameCodes(linked, renamed), proposals };
}

/** `tasks` with each code in `renamed` swapped for its new one, on the task and on the tasks below it. */
export function renameCodes(
  tasks: readonly TrackedTask[],
  renamed: ReadonlyMap<string, string>,
): TrackedTask[] {
  return tasks.map((task) => ({
    ...task,
    code: renamed.get(task.code) ?? task.code,
    ...(task.parent ? { parent: renamed.get(task.parent) ?? task.parent } : {}),
  }));
}

/** A task of the first list as a goal. It had no sentence, so the words of its code stand in until a person writes one. */
function fromFirstList(old: FirstTask): TrackedTask {
  const words = old.code.replace("-", " ");
  const said = (old.history ?? []).filter(
    (step, at, all) => step.activity && step.activity !== all[at - 1]?.activity,
  );
  return {
    code: old.code,
    kind: "goal",
    text: words.charAt(0).toUpperCase() + words.slice(1),
    agents: old.agents ?? [],
    createdAt: old.createdAt ?? 0,
    reports: said.map(({ at, agent, activity }) => ({ at, ...(agent ? { agent } : {}), text: activity })),
    ...(old.archivedAt ? { completedAt: old.archivedAt } : {}),
  };
}
