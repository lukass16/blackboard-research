import type { SubagentAdapter } from "./detector.js";

/**
 * Codex through `@agentclientprotocol/codex-acp`. A client that does not offer native subagent
 * sessions (lilac does not) sees each spawn as one ordinary tool call titled `spawnAgent`, whose
 * `rawInput` carries the task as `prompt`. The child's own work is not forwarded, so a Codex
 * subagent is one node with a start and an end, like OpenCode's.
 */
export const codex: SubagentAdapter = {
  launch(update) {
    if (update.title !== "spawnAgent") return undefined;
    const prompt = (update.rawInput as { prompt?: unknown } | undefined)?.prompt;
    return { prompt: typeof prompt === "string" && prompt ? prompt : undefined };
  },
  owner: () => undefined,
};
