import type { AgentHarness } from "../agents/providers.js";
import { bindingProfile } from "./traits.js";

/**
 * Put a composed profile in the slot that harness already reads, beside the shared rules.
 * Claude Code keeps `systemPrompt.append` (the same append the rules use).
 * Codex takes `developer_instructions` on `CODEX_CONFIG`, the developer-role message next to AGENTS.md.
 * OpenCode takes `agent.build.prompt` on `OPENCODE_CONFIG_CONTENT`, the primary agent's prompt.
 * The text goes in framed as binding. An empty profile changes nothing, so an agent with no traits keeps the harness's own voice.
 */
export function applyProfile(
  harness: AgentHarness | undefined,
  profile: string | undefined,
  base: { meta?: Record<string, unknown>; env?: Record<string, string> },
): { meta?: Record<string, unknown>; env?: Record<string, string> } {
  const text = bindingProfile(profile?.trim() ?? "");
  if (!harness || !text) return { meta: base.meta };
  if (harness === "claude-code") return { meta: appendClaude(base.meta, text) };
  if (harness === "codex")
    return { meta: base.meta, env: { CODEX_CONFIG: withCodexInstructions(base.env?.CODEX_CONFIG, text) } };
  return {
    meta: base.meta,
    env: { OPENCODE_CONFIG_CONTENT: withOpenCodePrompt(base.env?.OPENCODE_CONFIG_CONTENT, text) },
  };
}

function appendBlock(existing: unknown, text: string): string {
  const prior = typeof existing === "string" ? existing.trim() : "";
  return prior ? `${prior}\n\n${text}` : text;
}

/** Rules stay in front. The profile follows as its own block. */
function appendClaude(meta: Record<string, unknown> | undefined, text: string): Record<string, unknown> {
  const next = { ...meta };
  const current = next.systemPrompt;
  if (typeof current === "string") {
    next.systemPrompt = appendBlock(current, text);
    return next;
  }
  const append =
    current && typeof current === "object" && "append" in current
      ? (current as { append?: unknown }).append
      : undefined;
  next.systemPrompt = {
    ...(current && typeof current === "object" ? (current as Record<string, unknown>) : {}),
    append: appendBlock(append, text),
  };
  return next;
}

function objectConfig(raw: string | undefined, label: string): Record<string, unknown> {
  if (!raw) return {};
  let value: unknown;
  try {
    value = JSON.parse(raw) as unknown;
  } catch {
    throw new Error(`${label} is not JSON`);
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} is not a JSON object`);
  }
  return { ...value };
}

function nested(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return { ...value };
}

/** Codex merges this object into the thread config. `model` and the rest stay. */
function withCodexInstructions(raw: string | undefined, text: string): string {
  const config = objectConfig(raw, "CODEX_CONFIG");
  config.developer_instructions = appendBlock(config.developer_instructions, text);
  return JSON.stringify(config);
}

/** OpenCode's primary agent is `build`. Its prompt is appended; the model config stays. */
function withOpenCodePrompt(raw: string | undefined, text: string): string {
  const config = objectConfig(raw, "OPENCODE_CONFIG_CONTENT");
  const agent = nested(config.agent);
  const build = nested(agent.build);
  build.prompt = appendBlock(build.prompt, text);
  agent.build = build;
  config.agent = agent;
  return JSON.stringify(config);
}
