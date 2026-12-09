import type { ChannelThread } from "@lilac/core/channel-threads";

/** One line on a generator/critic loop: who is in it and where it stands. Undefined for any other thread. */
export function loopChip(thread: ChannelThread): string | undefined {
  const { workflow, round, ended } = thread;
  if (workflow?.kind !== "loop" || round === undefined) return undefined;
  const pair = `${workflow.generator} ⇄ ${workflow.critic}`;
  if (ended === "approved") return `${pair} · approved in round ${round}`;
  if (ended === "rounds") return `${pair} · stopped at round ${round} of ${workflow.maxRounds}`;
  if (thread.status === "closed") return `${pair} · stopped in round ${round}`;
  return `${pair} · round ${round} of ${workflow.maxRounds}`;
}

export type SweepStep = { label: string; state: "done" | "now" | "next" };

/**
 * A literature sweep's stages for the header: `Read 2/2 › Write › Check › Critic`. Stages before the current
 * one are done, and an approved sweep is done throughout. Undefined for any other thread.
 */
export function sweepSteps(thread: ChannelThread): SweepStep[] | undefined {
  const { workflow, stage, waiting, ended } = thread;
  if (workflow?.kind !== "sweep" || !stage) return undefined;
  const readers = workflow.readers.length;
  const heard = stage === "read" ? readers - (waiting?.length ?? 0) : readers;
  const labels = [`Read ${heard}/${readers}`, "Write", "Check", "Critic"];
  const at = ["read", "write", "check", "critic"].indexOf(stage);
  const live = thread.status === "open" && !ended;
  return labels.map((label, index) => ({
    label,
    state: ended === "approved" || index < at ? "done" : index === at && live ? "now" : "next",
  }));
}

/** A sweep's round, as the loop chip says it: where it is, or how it ended. */
export function sweepRound(thread: ChannelThread): string | undefined {
  const { workflow, round, ended } = thread;
  if (workflow?.kind !== "sweep" || round === undefined) return undefined;
  if (ended === "approved") return `approved in round ${round}`;
  if (ended === "rounds") return `stopped at round ${round} of ${workflow.maxRounds}`;
  if (thread.status === "closed") return `stopped in round ${round}`;
  return `round ${round} of ${workflow.maxRounds}`;
}

/** A loop still running: the user may stop it. Once the critic approves or the cap hits, only the lead's close remains. */
export const isStoppable = (thread: ChannelThread): boolean =>
  thread.status === "open" && thread.workflow !== undefined && thread.ended === undefined;
