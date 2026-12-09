import type { ChannelMessage, RosterMember, ThreadWorkflow, Verdict } from "../protocol.js";

export type LoopWorkflow = Extract<ThreadWorkflow, { kind: "loop" }>;
export type SweepWorkflow = Extract<ThreadWorkflow, { kind: "sweep" }>;

/**
 * Thread workflows: one rule for who gets a reply that names nobody. The generator/critic loop and the
 * literature sweep. The core counts rounds from the log, so a model cannot talk past the bound, and a restart
 * continues in the round it was in.
 */

/** Rounds a loop runs before the core stops it. Internal: the user and the lead cannot change it. */
export const LOOP_ROUNDS = 4;
export const LOOP_ROUNDS_CAP = 8;

/** The bound a loop runs under: its own, never past the cap. */
export const loopRounds = (workflow: LoopWorkflow) => Math.min(workflow.maxRounds, LOOP_ROUNDS_CAP);

export type LoopEnd = "approved" | "rounds";

/**
 * The loop's one stop condition, and the seam for more. Today it is the critic's verdict and the round
 * cap. A later check (such as a citation checker) adds its own verdict here and nothing else changes.
 */
export function endsLoop(verdict: Verdict, reviews: number, maxRounds: number): LoopEnd | undefined {
  if (verdict === "approve") return "approved";
  return reviews >= maxRounds ? "rounds" : undefined;
}

export type LoopState = {
  /** The round in progress, or the last one when the loop has ended. */
  round: number;
  ended?: LoopEnd;
  /** Who a reply that names nobody goes to next. */
  next: string;
};

/** Where a loop stands, read from the thread's lines: the critic's verdict lines are the rounds. */
export function loopState(
  workflow: LoopWorkflow,
  lines: readonly ChannelMessage[],
  opener: string,
): LoopState {
  const maxRounds = loopRounds(workflow);
  const reviews = lines.filter((line) => line.verdict);
  const last = reviews.at(-1)?.verdict;
  const ended = last ? endsLoop(last, reviews.length, maxRounds) : undefined;
  const speakers = lines.filter((line) => line.from === workflow.generator || line.from === workflow.critic);
  const lastSpeaker = speakers.at(-1)?.from;
  const next = ended ? opener : lastSpeaker === workflow.generator ? workflow.critic : workflow.generator;
  return { round: Math.min(ended ? reviews.length : reviews.length + 1, maxRounds), ended, next };
}

/** Same harness, provider, and model (an unset model is the harness default). Effort does not make a different model. */
export function sameModel(a: RosterMember, b: RosterMember): boolean {
  return a.harness === b.harness && a.provider === b.provider && a.model === b.model;
}

/** The workflow the lead asked for, with the core's round bound. Throws on a role that cannot work. */
export function makeLoop(generator: string, critic: string, participants: readonly string[]): LoopWorkflow {
  if (generator === critic) throw new Error("The generator and the critic must be two different members");
  for (const role of [generator, critic])
    if (!participants.includes(role)) throw new Error(`${role} must be one of the thread's participants`);
  return { kind: "loop", generator, critic, maxRounds: LOOP_ROUNDS };
}

/** Rounds a sweep runs before the core stops it, and the most a sweep may be given. */
export const SWEEP_ROUNDS = 3;
export const SWEEP_ROUNDS_CAP = 6;
export const SWEEP_READERS_MAX = 5;

export type SweepStage = "read" | "write" | "check" | "critic";

export type SweepState = {
  stage: SweepStage;
  /** The round in progress, or the last one when the sweep has ended. A revise starts the next. */
  round: number;
  ended?: LoopEnd;
  /** Who the sweep waits on: the readers not yet heard from, or the one role whose turn it is. The opener once ended. */
  next: string[];
};

/**
 * Where a sweep stands, read from its lines like a loop's: readers reply (in any order), the writer writes,
 * the checker gives a verdict, then the critic does. A revise from either sends the report back to the writer
 * and counts a round. An accept from the critic ends it, and so does the last round's revise.
 */
export function nextInSweep(
  workflow: SweepWorkflow,
  lines: readonly Pick<ChannelMessage, "from" | "verdict">[],
  opener: string,
): SweepState {
  const heard = new Set(lines.map((line) => line.from));
  const waiting = workflow.readers.filter((reader) => !heard.has(reader));
  if (waiting.length > 0) return { stage: "read", round: 1, next: waiting };
  const maxRounds = Math.min(workflow.maxRounds, SWEEP_ROUNDS_CAP);
  const turns = { write: workflow.writer, check: workflow.checker, critic: workflow.critic };
  let stage: keyof typeof turns = "write";
  let revises = 0;
  let ended: LoopEnd | undefined;
  for (const line of lines) {
    if (ended) break;
    if (line.from !== turns[stage]) continue;
    if (stage === "write") stage = "check";
    else if (line.verdict === "approve") {
      if (stage === "check") stage = "critic";
      else ended = "approved";
    } else if (line.verdict) {
      revises++;
      stage = "write";
    }
    if (!ended && revises >= maxRounds) ended = "rounds";
  }
  return { stage, round: Math.min(revises + 1, maxRounds), ended, next: [ended ? opener : turns[stage]] };
}

/** A sweep as the lead asked for it, with the core's round bound. Throws on a set of roles that cannot work. */
export function makeSweep(
  readers: readonly string[],
  writer: string,
  checker: string,
  critic: string,
  participants: readonly string[],
): SweepWorkflow {
  if (readers.length < 1 || readers.length > SWEEP_READERS_MAX)
    throw new Error(`A sweep takes 1 to ${SWEEP_READERS_MAX} readers`);
  const roles = [...readers, writer, checker, critic];
  if (new Set(roles).size !== roles.length)
    throw new Error("The readers, the writer, the checker and the critic must be different members");
  for (const role of roles)
    if (!participants.includes(role)) throw new Error(`${role} must be one of the thread's participants`);
  return { kind: "sweep", readers: [...readers], writer, checker, critic, maxRounds: SWEEP_ROUNDS };
}

/** Where a thread's workflow stands, whichever kind: round, end, who a line that names nobody goes to, and a sweep's stage. */
export function workflowState(workflow: ThreadWorkflow, lines: readonly ChannelMessage[], opener: string) {
  if (workflow.kind === "loop") {
    const { round, ended, next } = loopState(workflow, lines, opener);
    return { round, ended, next: [next], stage: undefined };
  }
  return nextInSweep(workflow, lines, opener);
}
