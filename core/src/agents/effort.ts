import type { Effort, Harness } from "../protocol.js";

/**
 * Reasoning efforts each harness actually accepts.
 * Claude Code: `CLAUDE_CODE_EFFORT_LEVEL`. Codex: `model_reasoning_effort` (no `max`).
 * OpenCode forwards `low` | `medium` | `high` on the OpenRouter request.
 */
export const HARNESS_EFFORT: Record<Harness, readonly Effort[]> = {
  "claude-code": ["low", "medium", "high", "xhigh", "max"],
  codex: ["low", "medium", "high", "xhigh"],
  opencode: ["low", "medium", "high"],
};
