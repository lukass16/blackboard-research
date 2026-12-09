import type { CoreCall, Tool } from "../research/mcp.js";
import { SUMMARY_LIMIT } from "./store.js";

/** The summary tools, served by the `lilac` MCP server to every agent. The core does the write. */

export const SUMMARY_GUIDANCE =
  "The project summary is a few lines a person reads first: what the project is about and where it stands. Read it with read_summary and change it with update_summary, never as a file.";

export const SUMMARY_TOOLS: Tool[] = [
  {
    name: "read_summary",
    description: "The project summary as it is now. Your prompt also carries it whenever it changes.",
    inputSchema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "update_summary",
    description: [
      "Replace the project summary with `text`, the complete new version in plain Markdown.",
      `A few short lines, at most ${SUMMARY_LIMIT} characters: what the project is about, what is known, what is next.`,
      "Keep it high level and edit it in place; it is not a log. Detail goes in files and task reports.",
    ].join(" "),
    inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
  },
];

/** The result for a summary tool, or `undefined` if `name` is not one. */
export async function callSummaryTool(name: string, args: Record<string, unknown>, call: CoreCall) {
  if (name === "read_summary")
    return ((await call("summary/read", undefined)) as { text: string }).text || "(empty)";
  if (name !== "update_summary") return undefined;
  if (typeof args.text !== "string") throw new Error("Need a text");
  const saved = (await call("summary/write", { text: args.text })) as { text: string };
  return `Saved the summary: ${saved.text.length} of ${SUMMARY_LIMIT} characters.`;
}
