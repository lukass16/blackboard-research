import { OPENROUTER_KEY_ENV, openRouterBase } from "../models/openrouter.js";
import type { Effort } from "../protocol.js";
import type { AgentSpec } from "./registry.js";

/**
 * Gateways an agent can reach its model through. `[agents.x] provider = "openrouter"` plus `model`
 * becomes the settings that agent already understands. The agents do the work: OpenCode ships an
 * OpenRouter provider, and Claude Code follows `ANTHROPIC_BASE_URL`. lilac only writes the settings.
 */
export const ANTHROPIC_KEY_ENV = "ANTHROPIC_API_KEY";

export const OPENAI_KEY_ENV = "OPENAI_API_KEY";
/** Codex ACP reads this in preference to `OPENAI_API_KEY` when the API-key method is selected. */
export const CODEX_KEY_ENV = "CODEX_API_KEY";

export const PROVIDER_KEY_ENV: Record<string, string> = {
  openrouter: OPENROUTER_KEY_ENV,
  anthropic: ANTHROPIC_KEY_ENV,
  openai: OPENAI_KEY_ENV,
};

/**
 * A roster member's `harness` field. `claude-code` is the Claude Code adapter.
 * Theory with `harness = "codex"` is Codex, whatever that member is named.
 */
export type AgentHarness = "claude-code" | "codex" | "opencode";

/** What each harness launches, and which CLI login it can use. OpenCode has no plan login. */
export const HARNESS: Record<AgentHarness, { command: string; args?: string[]; plan?: "claude" | "codex" }> =
  {
    "claude-code": { command: "claude-agent-acp", plan: "claude" },
    codex: { command: "codex-acp", plan: "codex" },
    opencode: { command: "opencode", args: ["acp"] },
  };

/** The shipped `[agents.*]` tables. Any other name uses the table's own `harness` field. */
const TABLE_HARNESS: Record<string, AgentHarness> = {
  claude: "claude-code",
  codex: "codex",
  opencode: "opencode",
};

/** Roster `harness`, or the reserved table name when a chat agent omits the field. */
export function resolveHarness(table: string, explicit?: string): AgentHarness {
  if (explicit) {
    if (explicit === "claude-code" || explicit === "codex" || explicit === "opencode") return explicit;
    throw new Error(`[agents.${table}] harness must be claude-code, codex, or opencode`);
  }
  return TABLE_HARNESS[table] ?? "claude-code";
}

/** OpenCode and Claude Code model id for direct Anthropic (with or without an `anthropic/` prefix). */
function anthropicModelId(model: string) {
  return model.includes("/") ? model : `anthropic/${model}`;
}

/** The non-secret settings for an agent that uses `spec.provider`. Empty when it names none. */
export function providerEnv(
  spec: AgentSpec,
  model: string | undefined,
  harness: AgentHarness,
  effort?: Effort,
): Record<string, string> {
  if (!spec.provider) return {};
  if (spec.provider === "openai") {
    if (harness !== "codex") throw new Error(`provider = "openai" is for the Codex adapter`);
    // No model means the account's own Codex default, which a ChatGPT login always accepts.
    const config = {
      ...(model ? { model } : {}),
      ...(effort ? { model_reasoning_effort: effort } : {}),
    };
    // Codex merges this over its own config. The key is not in here.
    return Object.keys(config).length > 0 ? { CODEX_CONFIG: JSON.stringify(config) } : {};
  }
  if (spec.provider === "anthropic") {
    if (harness === "codex") throw new Error(`the Codex adapter uses provider = "openai"`);
    if (!model) throw new Error(`provider = "anthropic" needs a model, such as "claude-haiku-4-5"`);
    const modelId = anthropicModelId(model);
    if (harness === "opencode") {
      // Key stays in the process environment; OpenCode reads `{env:ANTHROPIC_API_KEY}` at launch.
      const config = {
        model: modelId,
        small_model: modelId,
        autoupdate: false,
        provider: { anthropic: { options: { apiKey: "{env:ANTHROPIC_API_KEY}" } } },
      };
      return { OPENCODE_CONFIG_CONTENT: JSON.stringify(config) };
    }
    const claudeModel = modelId.replace(/^anthropic\//, "");
    // Effort is omitted when the draft leaves it unset, so the harness default stays.
    const env: Record<string, string> = {
      ANTHROPIC_MODEL: claudeModel,
      ANTHROPIC_DEFAULT_OPUS_MODEL: claudeModel,
      ANTHROPIC_DEFAULT_SONNET_MODEL: claudeModel,
      ANTHROPIC_DEFAULT_HAIKU_MODEL: claudeModel,
    };
    return Object.assign(env, claudeEffort(effort));
  }
  if (spec.provider !== "openrouter") throw new Error(`Unknown provider: ${spec.provider}`);
  if (harness === "codex") throw new Error(`the Codex adapter uses provider = "openai"`);
  if (!model) throw new Error(`provider = "openrouter" needs a model, such as "qwen/qwen3-coder"`);
  const base = openRouterBase();

  if (harness === "opencode") {
    // OpenCode's built-in `openrouter` provider reads OPENROUTER_API_KEY itself, so no key goes in this
    // config. Listing the model under `models` lets an id that OpenCode's catalog lacks still resolve.
    const config = {
      model: `openrouter/${model}`,
      small_model: `openrouter/${model}`,
      autoupdate: false,
      provider: {
        openrouter: {
          options: { baseURL: base },
          // Effort rides on the model request. OpenRouter ignores it when the model has none.
          models: { [model]: effort ? { options: { reasoning: { effort } } } : {} },
        },
      },
    };
    return { OPENCODE_CONFIG_CONTENT: JSON.stringify(config) };
  }

  // Claude Code speaks Anthropic's API. OpenRouter documents that skin as reliable for Anthropic models only.
  if (!model.startsWith("anthropic/")) {
    throw new Error(
      `Claude Code through OpenRouter supports anthropic/* models only; use opencode for ${model}`,
    );
  }
  const env: Record<string, string> = {
    ANTHROPIC_BASE_URL: base.replace(/\/v1$/, ""),
    // Blank, so a shell Anthropic key is not sent as well.
    ANTHROPIC_API_KEY: "",
    ANTHROPIC_MODEL: model,
    ANTHROPIC_DEFAULT_OPUS_MODEL: model,
    ANTHROPIC_DEFAULT_SONNET_MODEL: model,
    ANTHROPIC_DEFAULT_HAIKU_MODEL: model,
  };
  return Object.assign(env, claudeEffort(effort));
}

/** Claude Code applies this on the next request, including over a plan login. */
function claudeEffort(effort: Effort | undefined) {
  return effort ? { CLAUDE_CODE_EFFORT_LEVEL: effort } : {};
}

/** The environment variable that carries the key into this agent's process. The only place a key goes. */
export function keyEnvName(spec: AgentSpec) {
  if (!spec.provider || !spec.harness) return undefined;
  const harness = spec.harness;
  if (harness === "opencode") return PROVIDER_KEY_ENV[spec.provider];
  // Codex ACP selects the API-key method from CODEX_API_KEY, which wins over OPENAI_API_KEY.
  if (harness === "codex") return CODEX_KEY_ENV;
  // Claude Code through OpenRouter uses the gateway key as an auth token, not as Anthropic's API key.
  if (spec.provider === "openrouter") return "ANTHROPIC_AUTH_TOKEN";
  return PROVIDER_KEY_ENV[spec.provider];
}
