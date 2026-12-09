import type { AgentNode } from "@lilac/core/protocol";

/** `15s`, or `1m 4s` from a minute up. */
export function formatDuration(ms: number) {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

/** How long a finished node ran, for the detail view. */
export function runDuration(node: AgentNode) {
  if (node.endedAt === undefined) return undefined;
  return formatDuration(node.endedAt - node.startedAt);
}
