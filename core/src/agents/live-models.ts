import type { Keys } from "../models/keys.js";
import type { LoginStatus, ModelChoice } from "../protocol.js";
import { Trace } from "../trace.js";
import { launchAgent } from "./launch.js";
import type { AgentHarness } from "./providers.js";
import { commandForHarness } from "./registry.js";

const CACHE_MS = 5 * 60_000;
const PROBE_TIMEOUT_MS = 20_000;
const cache = new Map<AgentHarness, { at: number; models: ModelChoice[] }>();

/**
 * The models this account can run, asked of the harness itself: a throwaway ACP session lists them
 * (Codex from its app server, Claude Code from its SDK). Empty when the harness cannot start, so the
 * caller falls back. The default model comes first. Cached, since starting a harness is slow.
 */
export async function probeHarnessModels(
  harness: AgentHarness,
  deps: { cwd: string; logins: () => Promise<LoginStatus[]>; keys: Keys },
): Promise<ModelChoice[]> {
  const hit = cache.get(harness);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.models;
  const models = await listModels(harness, deps).catch(() => []);
  // A failed probe is not cached, so a login completed a moment later is seen on the next open.
  if (models.length > 0) cache.set(harness, { at: Date.now(), models });
  return models;
}

async function listModels(
  harness: AgentHarness,
  { cwd, logins, keys }: { cwd: string; logins: () => Promise<LoginStatus[]>; keys: Keys },
): Promise<ModelChoice[]> {
  const provider = harness === "codex" ? "openai" : "anthropic";
  const session = await Promise.race([
    launchAgent({
      name: harness,
      spec: { ...commandForHarness(harness), harness, provider },
      harness,
      cwd,
      trace: new Trace(),
      keys,
      planLogins: logins,
      mcpServers: [],
      onUpdate: () => {},
      onPermission: async () => ({ outcome: "cancelled" }),
    }),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("model probe timed out")), PROBE_TIMEOUT_MS),
    ),
  ]);
  session.close();
  // Claude's "default" is an alias for whichever model the account picks, not a model to launch.
  const rows = session.models.filter((model) => model.id !== "default");
  const current = rows.find((model) => model.id === session.currentModel);
  const ordered = current ? [current, ...rows.filter((model) => model !== current)] : rows;
  return ordered.map((model) => ({ id: model.id, name: model.name, effort: true }));
}
