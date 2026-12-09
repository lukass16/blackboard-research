import type { Handlers } from "../server.js";

/** The task and proposal calls that change something. Reads stay open everywhere. */
const TASK_WRITES = [
  "tasks/create",
  "tasks/update",
  "tasks/complete",
  "tasks/reopen",
  "tasks/remove",
  "tasks/report",
  "tasks/writeReport",
  "tasks/writeBrief",
  "tasks/acceptBrief",
  "tasks/dismissBrief",
  "tasks/writeReview",
  "tasks/propose",
  "tasks/accept",
  "tasks/dismiss",
  "tasks/assign",
  "tasks/unassign",
] as const;

/**
 * Tasks and proposals have one owner: the project's home. A core on another machine of a synced project reads
 * them but cannot change them, so two machines never write `tasks.json` apart. An agent there reports in the
 * channel and the lead at home records it.
 */
export function keepTasksAtHome(handlers: Handlers, atHome: () => boolean): Handlers {
  const guarded = { ...handlers };
  for (const method of TASK_WRITES) {
    const write = handlers[method] as (params: unknown) => unknown;
    (guarded[method] as (params: unknown) => unknown) = (params) => {
      if (!atHome())
        throw new Error(
          "Tasks are kept at the project's home machine. Say it in the channel and the lead records it.",
        );
      return write(params);
    };
  }
  return guarded;
}
