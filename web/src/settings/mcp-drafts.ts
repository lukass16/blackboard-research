import type { McpPreset } from "@lilac/core/mcp-presets";
import type { McpDraft, McpServerInfo, McpTransport } from "@lilac/core/protocol";

/** The form state: a saved server plus the token the user is typing, which never leaves this draft but for `keys/set`. */
export type Draft = McpDraft & { secretName: string; secretValue: string };

/** What a probe (the Test button) told us about one server. */
export type Probe = { ok: boolean; tools: string[]; message: string } | "checking";

export type Status = { tone: "ok" | "warn" | "bad" | "idle"; label: string };

/** One word of health for the card. A fresh probe beats what the config alone suggests. */
export function serverStatus(server: McpServerInfo, probe: Probe | undefined): Status {
  if (probe === "checking") return { tone: "idle", label: "Checking…" };
  if (probe) {
    return probe.ok
      ? { tone: "ok", label: `Working · ${probe.tools.length} tools` }
      : { tone: "bad", label: probe.message || "Not working" };
  }
  if (server.overridden) return { tone: "warn", label: "Replaced by a project plugin" };
  return { tone: "idle", label: "Not tested yet" };
}

/**
 * Whether the plugin needs auth and whether it has it. Null means none needed (a local program).
 * A token plugin is signed in once its key is saved. A browser sign-in is signed in once a test passes,
 * because the harness holds that login and the core cannot read it.
 */
export function authState(server: McpServerInfo, probe: Probe | undefined): "in" | "out" | null {
  if (server.secrets.length > 0) return server.secrets.every((secret) => secret.source) ? "in" : "out";
  if (server.transport === "stdio") return null;
  return typeof probe === "object" && probe.ok ? "in" : "out";
}

export function draftFrom(server: McpServerInfo, enabled: boolean): Draft {
  return {
    name: server.name,
    scope: server.scope,
    enabled,
    transport: server.transport,
    command: server.command,
    args: server.args,
    url: server.url,
    env: server.env,
    headers: server.headers,
    agents: server.agents,
    secretName: server.secrets[0]?.name ?? "",
    secretValue: "",
  };
}

export function draftFromPreset(preset: McpPreset): Draft {
  return {
    name: preset.id,
    scope: "project",
    enabled: true,
    transport: preset.transport,
    command: preset.command,
    args: preset.args ? [...preset.args] : [],
    url: preset.url,
    env: preset.env ? { ...preset.env } : {},
    headers: preset.headers ? { ...preset.headers } : {},
    agents: [],
    secretName: preset.secretName ?? "",
    secretValue: "",
  };
}

export function emptyDraft(transport: McpTransport): Draft {
  return {
    name: "",
    scope: "project",
    enabled: true,
    transport,
    command: "",
    args: [],
    url: "",
    env: {},
    headers: {},
    agents: [],
    secretName: "",
    secretValue: "",
  };
}
