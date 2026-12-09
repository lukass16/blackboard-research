import type { TaskCost, Usage } from "@lilac/core/protocol";
import { compactTokens } from "@lilac/core/protocol";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Time used as people read it: `40s`, `12m`, `2h 10m`, `3d 4h`. */
export function formatSpan(ms: number) {
  if (ms < MINUTE) return `${Math.round(ms / 1000)}s`;
  if (ms < HOUR) return `${Math.floor(ms / MINUTE)}m`;
  if (ms < DAY) return `${Math.floor(ms / HOUR)}h ${Math.floor((ms % HOUR) / MINUTE)}m`;
  return `${Math.floor(ms / DAY)}d ${Math.floor((ms % DAY) / HOUR)}h`;
}

/** The chips of one use: tokens, time, turns, and money only when an API key paid for it. */
export function usageChips(usage: Usage) {
  return [
    `${compactTokens(usage.tokens)} tokens`,
    formatSpan(usage.ms),
    `${usage.turns} ${usage.turns === 1 ? "turn" : "turns"}`,
    ...(usage.usd === undefined ? [] : [`$${usage.usd.toFixed(2)}`]),
  ];
}

export type LimitMeter = { label: string; text: string; fraction: number };

/** How far a Task is toward each of its limits. Money has none on a plan login. */
export function limitMeters(task: TaskCost, now: number): LimitMeter[] {
  const days = task.since === undefined ? 0 : (now - task.since) / DAY;
  const meters = [
    {
      label: "Tokens",
      used: task.tokens,
      limit: task.limit.tokens,
      text: `${compactTokens(task.tokens)} of ${compactTokens(task.limit.tokens)}`,
    },
    ...(task.usd === undefined
      ? []
      : [
          {
            label: "Money",
            used: task.usd,
            limit: task.limit.usd,
            text: `$${task.usd.toFixed(2)} of $${task.limit.usd.toFixed(0)}`,
          },
        ]),
    { label: "Days", used: days, limit: task.limit.days, text: `${Math.floor(days)} of ${task.limit.days}` },
  ];
  return meters.map(({ label, used, limit, text }) => ({ label, text, fraction: Math.min(1, used / limit) }));
}

/** A Task's share of the project's tokens, 0 to 1. */
export const shareOf = (task: Usage, project: Usage) =>
  project.tokens > 0 ? task.tokens / project.tokens : 0;
