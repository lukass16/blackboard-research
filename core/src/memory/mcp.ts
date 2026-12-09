import type { CoreCall, Tool } from "../research/mcp.js";
import { isMemoryScope } from "./store.js";

/**
 * The memory tools, served by the same `lilac` MCP server as the research tools. They forward to the
 * core, which does every write. The agent is never a tool argument: it is the server's `LILAC_AGENT`,
 * so a call can only reach the caller's own folder.
 */

/** Shown to every channel member with the tools. The detail is the memory skill. */
export const MEMORY_GUIDANCE =
  "Keep your own memory with remember, recall and rewrite_memory, never as files. A save is for what you will need after a restart and no file already says. The memory skill says how.";

const text = { type: "string" };
const where = {
  type: "string",
  description:
    "memory (true next week), notepad (true today) or topic (detail too long for memory). Default memory.",
};

export const MEMORY_TOOLS: Tool[] = [
  {
    name: "remember",
    description: [
      "Add one line to your memory, notepad or a topic file. Refused when the file would pass its size limit:",
      "the refusal shows the file, so merge, shorten or drop something with rewrite_memory, then save again.",
      "`name` is the topic when `where` is topic. `where` thread is this thread's note and needs no name.",
    ].join(" "),
    inputSchema: { type: "object", properties: { text, where, name: text }, required: ["text"] },
  },
  {
    name: "recall",
    description:
      "Read one of your files. `where` topic with no `name` lists your topics. The memory, notepad and topic titles are already in your first prompt, so recall is for a topic's text.",
    inputSchema: { type: "object", properties: { where, name: text }, required: [] },
  },
  {
    name: "rewrite_memory",
    description:
      "Replace a whole file with a shorter one: how you prune. Send the complete new text. The old version is kept.",
    inputSchema: { type: "object", properties: { where, text, name: text }, required: ["where", "text"] },
  },
];

/** The result for a memory tool, or `undefined` if `name` is not one. `agent` is the calling member. */
export async function callMemoryTool(
  name: string,
  args: Record<string, unknown>,
  call: CoreCall,
  agent?: string,
) {
  if (!MEMORY_TOOLS.some((tool) => tool.name === name)) return undefined;
  if (!agent) throw new Error(`${name} is only for channel members`);
  const scope = args.where ?? "memory";
  if (!isMemoryScope(scope)) throw new Error("where is one of: memory, notepad, topic, thread");
  const params = { agent, where: scope, name: typeof args.name === "string" ? args.name : undefined };
  const body = typeof args.text === "string" ? args.text : "";
  if (name === "recall") return ((await call("memory/recall", params)) as { text: string }).text;
  const saved = (await call(name === "remember" ? "memory/remember" : "memory/rewrite", {
    ...params,
    text: body,
  })) as { size: number; limit: number };
  return `Saved to ${scope}: ${saved.size} of ${saved.limit} characters.`;
}
