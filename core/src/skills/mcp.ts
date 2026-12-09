import type { CoreCall, Tool } from "../research/mcp.js";

/**
 * `propose_skill`, served by the same `lilac` MCP server. The agent is the server's `LILAC_AGENT`, never an
 * argument, so a proposal can only be for the caller. A person accepts it in the agent window.
 */

const text = { type: "string" };

export const SKILL_TOOLS: Tool[] = [
  {
    name: "propose_skill",
    description:
      "Suggest a skill for a procedure you keep repeating: a short how-to you would want in front of you next time. `name` is lowercase words joined by hyphens, `description` says when to use it (one or two sentences), and `text` is the how-to in markdown. A person accepts it; only then is it yours. Not for facts (use remember) or one-off steps. Up to 3 proposals wait at once.",
    inputSchema: {
      type: "object",
      properties: { name: text, description: text, text },
      required: ["name", "description", "text"],
    },
  },
];

/** The result for a skill tool, or `undefined` if `name` is not one. `agent` is the calling member. */
export async function callSkillTool(
  name: string,
  args: Record<string, unknown>,
  call: CoreCall,
  agent?: string,
) {
  if (name !== "propose_skill") return undefined;
  if (!agent) throw new Error("propose_skill is only for channel members");
  const field = (key: string) => (typeof args[key] === "string" ? (args[key] as string) : "");
  const proposal = (await call("skills/propose", {
    agent,
    name: field("name"),
    description: field("description"),
    text: field("text"),
  })) as { name: string };
  return `Proposed skill "${proposal.name}". It becomes yours when a person accepts it.`;
}
