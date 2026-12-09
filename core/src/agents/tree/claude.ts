import type { SessionUpdate } from "@agentclientprotocol/sdk";
import type { SubagentAdapter } from "./detector.js";

/**
 * Claude Code through `@agentclientprotocol/claude-agent-acp`. Its Task tool (named Agent in newer
 * versions) is a `tool_call` of kind `think` with `_meta.claudeCode.toolName` and a `rawInput` of
 * `{ subagent_type, description, prompt }`; the title is the description once the input is complete.
 * Everything a subagent does is streamed too, each update stamped `_meta.claudeCode.parentToolUseId`
 * with the id of the Task call that owns it. Its result is the Task call's own completed or failed update.
 */

type ClaudeMeta = {
  toolName?: string;
  parentToolUseId?: string;
  // Progress beats carry the subagent's type before its input is complete.
  toolResponse?: { subagentType?: string };
};

const claudeMeta = (update: SessionUpdate) =>
  (update._meta as { claudeCode?: ClaudeMeta } | null | undefined)?.claudeCode;

const text = (value: unknown) => (typeof value === "string" && value ? value : undefined);

export const claudeCode: SubagentAdapter = {
  launch(update) {
    const meta = claudeMeta(update);
    if (meta?.toolName !== "Task" && meta?.toolName !== "Agent") return undefined;
    const input = (update.rawInput ?? {}) as Record<string, unknown>;
    return {
      type: text(input.subagent_type) ?? text(meta.toolResponse?.subagentType),
      description: text(input.description),
      prompt: text(input.prompt),
    };
  },
  owner: (update) => claudeMeta(update)?.parentToolUseId,
};
