import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { RECOMMENDED_MODELS } from "../models/openrouter.js";
import type {
  Effort,
  Harness,
  HarnessCatalog,
  HarnessFix,
  LoginStatus,
  ModelChoice,
  ModelGroup,
  ProviderReadiness,
} from "../protocol.js";
import { HARNESS_EFFORT } from "./effort.js";
import { commandForHarness } from "./registry.js";

/** Short names for the OpenRouter picks the composer used to list. The live catalog name wins when it loads. */
const OPENROUTER_LABEL: Record<string, string> = {
  "qwen/qwen3-coder": "Qwen",
  "deepseek/deepseek-v3.2": "DeepSeek",
  "moonshotai/kimi-k2.5": "Kimi",
  "z-ai/glm-4.7": "GLM",
  "minimax/minimax-m2.5": "MiniMax",
  "openai/gpt-oss-120b": "gpt-oss",
};

/**
 * Claude Code models shown when the live account list is unavailable (not installed or logged in).
 * Haiku is the one this repo already starts. Sonnet and Opus are ids the bundled Claude Agent SDK knows.
 */
const ANTHROPIC_MODELS: ModelChoice[] = [
  { id: "claude-haiku-4-5", name: "Haiku", effort: true },
  { id: "claude-sonnet-5", name: "Sonnet", effort: true },
  { id: "claude-opus-4-8", name: "Opus", effort: true },
];

const HARNESS_LABEL: Record<Harness, string> = {
  "claude-code": "Claude Code",
  codex: "Codex",
  opencode: "OpenCode",
};

export type CatalogInput = {
  /** True when that ACP command can be spawned. */
  present: (command: string) => boolean;
  logins: LoginStatus[];
  keys: Array<{ provider: string; source: string | null }>;
  /** Models each harness reports for this account. A missing or empty entry uses the fallback. */
  live: Partial<Record<Harness, ModelChoice[]>>;
  /** OpenRouter rows. Empty falls back to the recommended ids. */
  openRouter: Array<{ id: string; name: string }>;
  /** Providers found in the user's OpenCode config, besides OpenRouter. */
  opencodeGroups: ModelGroup[];
};

/** The edit modal's harness list. Pure: callers pass what is installed and which keys exist. */
export function buildHarnessCatalog(input: CatalogInput): HarnessCatalog[] {
  const openRouter = openRouterGroup(input.openRouter);
  return [
    harnessEntry("claude-code", input, [
      {
        provider: "anthropic",
        label: "Anthropic",
        models: input.live["claude-code"]?.length ? input.live["claude-code"] : ANTHROPIC_MODELS,
      },
    ]),
    // No fallback list: a guessed id is rejected by accounts that lack it. Codex then uses its own default.
    harnessEntry("codex", input, [{ provider: "openai", label: "OpenAI", models: input.live.codex ?? [] }]),
    harnessEntry("opencode", input, [openRouter, ...input.opencodeGroups]),
  ];
}

function harnessEntry(harness: Harness, input: CatalogInput, groups: ModelGroup[]): HarnessCatalog {
  const command = commandForHarness(harness).command;
  const installed = input.present(command);
  const providers = [...new Set(groups.map((group) => group.provider))];
  return {
    harness,
    label: HARNESS_LABEL[harness],
    installed,
    ...(installed ? {} : { installWarning: `${HARNESS_LABEL[harness]} is not installed (${command}).` }),
    efforts: [...HARNESS_EFFORT[harness]] as Effort[],
    groups,
    readiness: providers.map((provider) => providerReadiness(harness, provider, input)),
  };
}

function openRouterGroup(models: Array<{ id: string; name: string }>): ModelGroup {
  const rows =
    models.length > 0 ? models : RECOMMENDED_MODELS.map((id) => ({ id, name: OPENROUTER_LABEL[id] ?? id }));
  return {
    provider: "openrouter",
    label: "OpenRouter",
    models: rows.map((model) => ({
      id: model.id,
      name: model.name || OPENROUTER_LABEL[model.id] || model.id,
      effort: true,
    })),
  };
}

/** Plan login covers Claude Code and Codex. Every other provider needs its own key. OpenRouter always does. */
function providerReadiness(harness: Harness, provider: string, input: CatalogInput): ProviderReadiness {
  const hasKey = input.keys.some((key) => key.provider === provider && key.source);
  if (provider === "anthropic" && harness === "claude-code")
    return planOrKey("claude", "anthropic", "Claude Code", input, hasKey);
  if (provider === "openai" && harness === "codex")
    return planOrKey("codex", "openai", "Codex", input, hasKey);
  if (hasKey) return { provider, ok: true, fixes: [] };
  const name = provider === "openrouter" ? "OpenRouter" : provider;
  return {
    provider,
    ok: false,
    warning: `${name} key is not set.`,
    fixes: [{ kind: "key", provider }],
  };
}

function planOrKey(
  plan: "claude" | "codex",
  provider: string,
  label: string,
  input: CatalogInput,
  hasKey: boolean,
): ProviderReadiness {
  const loggedIn = input.logins.some((login) => login.harness === plan && login.state === "plan");
  if (loggedIn || hasKey) return { provider, ok: true, fixes: [] };
  const fixes: HarnessFix[] = [
    { kind: "login", harness: plan },
    { kind: "key", provider },
  ];
  return { provider, ok: false, warning: `${label} is not logged in and has no API key.`, fixes };
}

const coreBin = fileURLToPath(new URL("../../node_modules/.bin/", import.meta.url));

/** The ACP binary next to the core, or on `PATH`. Tests pass their own `present`. */
export function commandPresent(command: string): boolean {
  if (existsSync(path.join(coreBin, command))) return true;
  const found = spawnSync("sh", ["-c", 'command -v "$1"', "sh", command], { encoding: "utf8" });
  return found.status === 0;
}

/**
 * Providers a user added in OpenCode's config. OpenRouter is not repeated here; the catalog already lists it.
 * A missing file or a comment-only jsonc is an empty list, not an error.
 */
export function readOpencodeGroups(env: NodeJS.ProcessEnv = process.env, home = homedir()): ModelGroup[] {
  const files = [
    env.OPENCODE_CONFIG,
    path.join(home, ".config", "opencode", "opencode.json"),
    path.join(home, ".config", "opencode", "opencode.jsonc"),
  ].filter((file): file is string => Boolean(file));
  const groups: ModelGroup[] = [];
  const seen = new Set<string>();
  for (const file of files) {
    for (const group of groupsFromOpencodeConfig(readJson(file))) {
      if (seen.has(group.provider)) continue;
      seen.add(group.provider);
      groups.push(group);
    }
  }
  return groups;
}

/** `provider.<id>.models` in an OpenCode config object. */
export function groupsFromOpencodeConfig(parsed: unknown): ModelGroup[] {
  if (!parsed || typeof parsed !== "object") return [];
  const provider = (parsed as { provider?: unknown }).provider;
  if (!provider || typeof provider !== "object") return [];
  const groups: ModelGroup[] = [];
  for (const [id, value] of Object.entries(provider)) {
    if (id === "openrouter" || !value || typeof value !== "object") continue;
    const models = (value as { models?: unknown }).models;
    if (!models || typeof models !== "object") continue;
    const choices: ModelChoice[] = [];
    for (const [modelId, meta] of Object.entries(models)) {
      if (!modelId || /\s/.test(modelId)) continue;
      const named = meta && typeof meta === "object" ? (meta as { name?: unknown }).name : undefined;
      choices.push({
        id: modelId,
        name: typeof named === "string" && named ? named : modelId,
        effort: false,
      });
    }
    if (choices.length > 0) groups.push({ provider: id, label: id, models: choices });
  }
  return groups;
}

function readJson(file: string): unknown {
  try {
    const text = readFileSync(file, "utf8");
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}
