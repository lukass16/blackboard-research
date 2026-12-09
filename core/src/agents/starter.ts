import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "smol-toml";
import { RECOMMENDED_MODELS } from "../models/openrouter.js";
import type { Project, ProjectConfig } from "../project.js";

/**
 * The agents the empty chat offers with one click. Each is a ready `[agents.<name>]` table for
 * `lilac.toml`. They name a provider only: the key is never written here, it comes from the
 * environment or Settings when the agent starts.
 */
export const STARTER_AGENTS = {
  opencode: `[agents.opencode]\nprovider = "openrouter"\nmodel = "${RECOMMENDED_MODELS[0]}"\n`,
  claude: `[agents.claude]\nprovider = "anthropic"\nmodel = "claude-haiku-4-5"\n`,
  // Codex uses its own CLI login when present. No model: Codex picks the default its account can run.
  codex: `[agents.codex]\nprovider = "openai"\n`,
};

export type StarterAgent = keyof typeof STARTER_AGENTS;

/** Append a starter agent to the project's `lilac.toml` (comments and the rest stay as written). */
export async function addStarterAgent(project: Project, agent: StarterAgent) {
  const table = STARTER_AGENTS[agent];
  if (!table) throw new Error(`No starter agent: ${agent}`);
  const file = path.join(project.root, "lilac.toml");
  const current = await readFile(file, "utf8").catch(() => "");
  const config = parse(current) as ProjectConfig;
  if (config.agents?.[agent]) throw new Error(`lilac.toml already has [agents.${agent}]`);
  const separator = current === "" || current.endsWith("\n\n") ? "" : current.endsWith("\n") ? "\n" : "\n\n";
  const next = `${current}${separator}${table}`;
  await writeFile(file, next);
  // Keep the open project in step with the file, so the orchestrator can pick the agent up.
  project.config.agents = (parse(next) as ProjectConfig).agents;
}
