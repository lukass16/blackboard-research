import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Skill } from "../protocol.js";
import { SUMMARY_GUIDANCE } from "../summary/mcp.js";
import type { LinkedSource } from "./links/links.js";
import { type ContextProvider, estimateTokens } from "./provider.js";

// Most tokens each provider spends of its own accord, whatever the budget allows.
const LINKS_TOKENS = 800;

/** What the built-in providers read from. The core wires these up; tests pass stand-ins. */
export type ContextSources = {
  // Shared channel rules from `.lilac/rules/SKILL.md`. Sent once, with the system prompt.
  readRules: () => Promise<string | undefined>;
  // Rules for the lilac tools (questions, papers). Sent once, with the system prompt.
  guidance: string;
  // The project map, current as of now.
  readMap: () => Promise<string>;
  // Link the project's skills where agents read them, then list them.
  loadSkills: () => Promise<Skill[]>;
  // Where the map is also written, so the agent can re-read it on its own.
  mapFile: string;
  // The project summary, "" until someone writes one.
  readSummary: () => Promise<string>;
  // The cached links, with the file each one's Markdown is in.
  readLinks: () => Promise<LinkedSource[]>;
};

/** The built-in contexts, as providers. Their order here is the default priority. */
export function builtinProviders(sources: ContextSources): ContextProvider[] {
  return [
    {
      name: "rules",
      placement: "system",
      provide: async () => {
        const text = await sources.readRules();
        return text ? { text } : undefined;
      },
    },
    {
      name: "guidance",
      placement: "system",
      provide: async () => ({ text: sources.guidance }),
    },
    {
      name: "skills",
      placement: "native",
      provide: async () => {
        // Loading is the point: it links each skill where Claude Code and OpenCode look.
        const loaded = (await sources.loadSkills()).filter((skill) => !skill.error);
        if (loaded.length === 0) return undefined;
        return {
          // What the agent sees of each skill before it opens one: its name and description.
          text: loaded.map((skill) => `${skill.name}: ${skill.description}`).join("\n"),
          meta: { names: loaded.map((skill) => skill.name) },
        };
      },
    },
    {
      name: "map",
      placement: "prompt",
      provide: async () => {
        const text = await sources.readMap();
        return text ? { text, uri: pathToFileURL(path.resolve(sources.mapFile)).href } : undefined;
      },
    },
    {
      // The summary is short by its own limit, so it is never cut.
      name: "summary",
      placement: "prompt",
      provide: async () => {
        const summary = (await sources.readSummary()).trim();
        return {
          text: summary
            ? `${SUMMARY_GUIDANCE}\n\n${summary}`
            : `${SUMMARY_GUIDANCE}\nIt is empty. Write one with update_summary once you know what the project is about.`,
        };
      },
    },
    {
      name: "links",
      placement: "prompt",
      provide: async (_agent, budget) => {
        const linked = await sources.readLinks();
        if (linked.length === 0) return undefined;
        const lines = ["Linked sources, cached as Markdown. Read the file for the full text:"];
        const room = Math.min(LINKS_TOKENS, budget);
        for (const [index, link] of linked.entries()) {
          const line = `- ${link.title} (${link.url}): ${link.summary} -> ${link.file}`;
          const more = `…and ${linked.length - index} more under the library graph`;
          if (estimateTokens([...lines, line, more].join("\n")) > room) {
            lines.push(more);
            break;
          }
          lines.push(line);
        }
        return { text: lines.join("\n") };
      },
    },
  ];
}
