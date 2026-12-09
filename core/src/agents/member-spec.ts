import type { RosterMember } from "../protocol.js";
import { type AgentHarness, providerEnv } from "./providers.js";
import { type AgentConfig, type AgentSpec, commandForHarness, registerAgents } from "./registry.js";

/** `[agents.*]` table that holds a harness's shared launch command. */
const TABLE: Record<AgentHarness, string> = {
  "claude-code": "claude",
  codex: "codex",
  opencode: "opencode",
};

/** Gateway when the roster row does not name one. */
export function defaultProvider(harness: AgentHarness): string {
  if (harness === "claude-code") return "anthropic";
  if (harness === "codex") return "openai";
  return "openrouter";
}

/**
 * Model a launch uses when the row has none.
 * Haiku is what the starter agent launches. Codex has none: it uses its account's default.
 * Qwen is the first OpenRouter pick.
 */
export function defaultModel(harness: AgentHarness): string | undefined {
  if (harness === "claude-code") return "claude-haiku-4-5";
  if (harness === "codex") return undefined;
  return "qwen/qwen3-coder";
}

/**
 * ACP launch for one roster member.
 * A row with no model, provider, or effort keeps the shared `[agents.<harness>]` table, which is how
 * projects launched before per-agent models. Once the row names a model, that row wins, including
 * over `ANTHROPIC_MODEL` / `OPENCODE_CONFIG_CONTENT` in the shared table.
 */
export function memberSpec(member: RosterMember, agents?: Record<string, AgentConfig>): AgentSpec {
  const table = TABLE[member.harness];
  const shared = agents?.[table];
  if (!member.model && !member.provider && !member.effort) {
    if (shared) return registerAgents({ [table]: { ...shared, harness: member.harness } })[table];
    return { ...commandForHarness(member.harness), harness: member.harness };
  }
  const provider = member.provider?.trim() || defaultProvider(member.harness);
  const model = member.model?.trim() || shared?.model || defaultModel(member.harness);
  const command = shared?.command ?? commandForHarness(member.harness).command;
  const args = shared?.args ?? commandForHarness(member.harness).args;
  const base: AgentSpec = { command, args, provider, model, harness: member.harness };
  // The member's model rebuilds these. A project env such as PYTHONDONTWRITEBYTECODE stays.
  const generated = providerEnv(base, model, member.harness, member.effort);
  const kept: Record<string, string> = {};
  for (const [key, value] of Object.entries(shared?.env ?? {})) {
    if (!GENERATED_ENV.has(key)) kept[key] = value;
  }
  return { ...base, env: { ...kept, ...generated } };
}

const GENERATED_ENV = new Set([
  "ANTHROPIC_MODEL",
  "ANTHROPIC_DEFAULT_OPUS_MODEL",
  "ANTHROPIC_DEFAULT_SONNET_MODEL",
  "ANTHROPIC_DEFAULT_HAIKU_MODEL",
  "ANTHROPIC_BASE_URL",
  "ANTHROPIC_API_KEY",
  "CLAUDE_CODE_EFFORT_LEVEL",
  "OPENCODE_CONFIG_CONTENT",
  "CODEX_CONFIG",
]);
