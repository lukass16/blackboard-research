import type { SubagentAdapter } from "./detector.js";

/**
 * OpenCode (`opencode acp`). Its `task` tool is a `tool_call` titled `task` whose `rawInput` fills in as
 * `{ description, prompt, subagent_type }`; the title then becomes the description, and the result is
 * wrapped in `<task_result>`. OpenCode does not forward what the child session does, so a subagent here
 * is one node with a start and an end, and no activity of its own (see fixtures/opencode-task.json).
 */
export const openCode: SubagentAdapter = {
  launch(update) {
    const input = (update.rawInput ?? {}) as Record<string, unknown>;
    const type = typeof input.subagent_type === "string" ? input.subagent_type : undefined;
    if (!type && !(update.sessionUpdate === "tool_call" && update.title === "task")) return undefined;
    return {
      type,
      description: typeof input.description === "string" ? input.description : undefined,
      prompt: typeof input.prompt === "string" ? input.prompt : undefined,
    };
  },
  owner: () => undefined,
  report: (text) => text.match(/<task_result>\s*([\s\S]*?)\s*<\/task_result>/)?.[1] ?? text,
};
