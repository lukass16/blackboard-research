import type { McpServer } from "@agentclientprotocol/sdk";
import { secretRef } from "./mcp-presets.js";
import type { AgentHarness } from "./providers.js";

/**
 * One MCP server from config. A stdio server has `command`. A remote server has `url`.
 * `env` and `headers` hold `${NAME}` references. The secret itself is never stored here.
 */
export type McpToolConfig = {
  enabled?: boolean;
  /** Roster names that receive this server. Absent means every agent. */
  agents?: string[];
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  /** Remote transport. Absent with a url means HTTP. */
  transport?: "http" | "sse";
  headers?: Record<string, string>;
};

/** What a session can hand to ACP after secrets are filled in and the agent is chosen. */
export type NormalizedMcp = {
  enabled: boolean;
  agents?: string[];
} & (
  | { transport: "stdio"; command: string; args: string[]; env: Record<string, string> }
  | { transport: "http" | "sse"; url: string; headers: Record<string, string> }
);

export type McpSkip = { name: string; reason: string };

/**
 * What the adapters lilac ships advertise on `initialize`.
 * Claude Code 0.84 and OpenCode 1.18 advertise HTTP and SSE. Codex ACP 2.1 advertises HTTP only.
 * A live session still trusts that process's `mcpCapabilities`, not this table.
 */
export const HARNESS_MCP: Record<AgentHarness, { http: boolean; sse: boolean }> = {
  "claude-code": { http: true, sse: true },
  codex: { http: true, sse: false },
  opencode: { http: true, sse: true },
};

const NAME = /^[A-Za-z][A-Za-z0-9_-]*$/;
const SECRET_REF = /\$\{([A-Z][A-Z0-9_]*)\}/g;
// A pasted token. A `${NAME}` reference does not match once those refs are removed.
const RAW_SECRET = /(?:sk-[A-Za-z0-9]|github_pat_|ghp_|ntn_|xox[baprs]-)|Bearer\s+[A-Za-z0-9._-]{8,}/;

/** Names a value borrows from the key store. */
export function secretRefs(value: string): string[] {
  return [...value.matchAll(SECRET_REF)].map((match) => match[1]);
}

/** Refuse a token written into config. The message does not repeat the value. */
export function assertNoRawSecret(value: string) {
  const bare = value.replace(SECRET_REF, "");
  if (RAW_SECRET.test(bare)) {
    throw new Error(`Store the token in Settings and reference it as ${secretRef("NAME")}`);
  }
}

function record(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

function stringMap(value: unknown): Record<string, string> | undefined {
  if (value === undefined) return {};
  const obj = record(value);
  if (!obj) return undefined;
  const out: Record<string, string> = {};
  for (const [key, item] of Object.entries(obj)) {
    if (typeof item !== "string") return undefined;
    out[key] = item;
  }
  return out;
}

function stringList(value: unknown): string[] | undefined {
  if (value === undefined) return [];
  const list = Array.isArray(value) ? value : [value];
  if (!list.every((item) => typeof item === "string")) return undefined;
  return list.map((item) => item.trim()).filter(Boolean);
}

/** Turn one toml or json entry into a server, or say why it cannot be used. */
export function parseMcpEntry(
  raw: unknown,
): { ok: true; spec: NormalizedMcp } | { ok: false; reason: string } {
  const obj = record(raw);
  if (!obj) return { ok: false, reason: "server config must be a table" };
  const enabled = obj.enabled === undefined ? true : obj.enabled === true;
  if (obj.enabled !== undefined && typeof obj.enabled !== "boolean") {
    return { ok: false, reason: "enabled must be true or false" };
  }
  const agents = stringList(obj.agents);
  if (!agents) return { ok: false, reason: "agents must be a list of names" };
  if (agents.some((name) => !NAME.test(name))) return { ok: false, reason: "an agent name is not valid" };

  const command = typeof obj.command === "string" ? obj.command.trim() : "";
  const url = typeof obj.url === "string" ? obj.url.trim() : "";
  if (command && url) return { ok: false, reason: "use a command or a url, not both" };
  if (!command && !url) return { ok: false, reason: "needs a command or a url" };

  const shared = { enabled, ...(agents.length > 0 ? { agents } : {}) };
  if (command) {
    if (obj.transport !== undefined) return { ok: false, reason: "a command server has no transport" };
    const args = stringList(obj.args);
    const env = stringMap(obj.env);
    if (!args || !env) return { ok: false, reason: "args and env must be strings" };
    for (const value of Object.values(env)) assertNoRawSecret(value);
    return { ok: true, spec: { ...shared, transport: "stdio", command, args, env } };
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, reason: "url must be an http(s) address" };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, reason: "url must be an http(s) address" };
  }
  const transport = obj.transport === undefined ? "http" : obj.transport;
  if (transport !== "http" && transport !== "sse")
    return { ok: false, reason: "transport must be http or sse" };
  const headers = stringMap(obj.headers);
  if (!headers) return { ok: false, reason: "headers must be strings" };
  for (const value of Object.values(headers)) assertNoRawSecret(value);
  return { ok: true, spec: { ...shared, transport, url, headers } };
}

/** The table lilac writes under `[tools.name]`, or into the user `mcp.json`. No secret values. */
export function specRecord(spec: NormalizedMcp): McpToolConfig {
  const tail: McpToolConfig = {
    ...(spec.enabled ? {} : { enabled: false }),
    ...(spec.agents?.length ? { agents: spec.agents } : {}),
  };
  if (spec.transport === "stdio") {
    return {
      command: spec.command,
      ...(spec.args.length > 0 ? { args: spec.args } : {}),
      ...(Object.keys(spec.env).length > 0 ? { env: spec.env } : {}),
      ...tail,
    };
  }
  return {
    url: spec.url,
    ...(spec.transport === "sse" ? { transport: "sse" as const } : {}),
    ...(Object.keys(spec.headers).length > 0 ? { headers: spec.headers } : {}),
    ...tail,
  };
}

function fill(
  value: string,
  resolve: (name: string) => string | undefined,
): { value: string } | { missing: string } {
  let missing: string | undefined;
  const next = value.replace(SECRET_REF, (whole, name: string) => {
    const secret = resolve(name);
    if (!secret) {
      missing = name;
      return whole;
    }
    return secret;
  });
  // A half-filled string would still hold a secret. Drop the whole value.
  if (missing) return { missing };
  return { value: next };
}

/**
 * Servers for one agent. Project entries override user entries of the same name.
 * A missing secret drops the server. The placeholder is never sent to the agent.
 */
export function buildMcpServers(
  tools: Record<string, unknown> | undefined,
  agent: string,
  resolve: (name: string) => string | undefined,
): { servers: McpServer[]; problems: McpSkip[] } {
  const servers: McpServer[] = [];
  const problems: McpSkip[] = [];
  for (const [name, raw] of Object.entries(tools ?? {})) {
    if (!NAME.test(name)) {
      problems.push({ name, reason: "name must start with a letter" });
      continue;
    }
    let spec: NormalizedMcp;
    try {
      const parsed = parseMcpEntry(raw);
      if (!parsed.ok) {
        problems.push({ name, reason: parsed.reason });
        continue;
      }
      spec = parsed.spec;
    } catch (error) {
      problems.push({ name, reason: error instanceof Error ? error.message : "invalid server" });
      continue;
    }
    if (!spec.enabled) continue;
    if (spec.agents && !spec.agents.includes(agent)) continue;
    if (spec.transport === "stdio") {
      const env: { name: string; value: string }[] = [];
      let missing: string | undefined;
      for (const [key, value] of Object.entries(spec.env)) {
        const filled = fill(value, resolve);
        if ("missing" in filled) {
          missing = filled.missing;
          break;
        }
        env.push({ name: key, value: filled.value });
      }
      if (missing) {
        problems.push({ name, reason: `needs ${missing}` });
        continue;
      }
      servers.push({ name, command: spec.command, args: spec.args, env });
      continue;
    }
    const headers: { name: string; value: string }[] = [];
    let missing: string | undefined;
    for (const [key, value] of Object.entries(spec.headers)) {
      const filled = fill(value, resolve);
      if ("missing" in filled) {
        missing = filled.missing;
        break;
      }
      headers.push({ name: key, value: filled.value });
    }
    if (missing) {
      problems.push({ name, reason: `needs ${missing}` });
      continue;
    }
    servers.push({ type: spec.transport, name, url: spec.url, headers });
  }
  return { servers, problems };
}

/**
 * HTTP and SSE ride only when `initialize` advertised them. Stdio is always sent.
 * ACP requires every agent to accept stdio.
 */
export function filterMcpServers(
  servers: readonly McpServer[],
  caps: { http?: boolean; sse?: boolean } | undefined,
): { sent: McpServer[]; skipped: McpSkip[] } {
  const sent: McpServer[] = [];
  const skipped: McpSkip[] = [];
  for (const server of servers) {
    const type = "type" in server ? server.type : "stdio";
    if (type === "stdio" || (type === "http" && caps?.http) || (type === "sse" && caps?.sse)) {
      sent.push(server);
      continue;
    }
    const reason =
      type === "http" || type === "sse"
        ? `${type.toUpperCase()} is not advertised by this agent`
        : `${type} is not a supported MCP transport`;
    skipped.push({ name: server.name, reason });
  }
  return { sent, skipped };
}

/** Why a remote server stays off for some roster members, from the shipped adapters. */
export function remoteNote(
  transport: "http" | "sse",
  agents: string[] | undefined,
  roster: ReadonlyArray<{ name: string; harness: AgentHarness }>,
): string | undefined {
  const members = agents?.length ? roster.filter((member) => agents.includes(member.name)) : roster;
  const missed = members.filter((member) => !HARNESS_MCP[member.harness][transport]);
  if (missed.length === 0) return undefined;
  const labels = [...new Set(missed.map((member) => harnessLabel(member.harness)))];
  return `Not sent to ${labels.join(" or ")}. That agent does not advertise ${transport.toUpperCase()}.`;
}

function harnessLabel(harness: AgentHarness) {
  if (harness === "claude-code") return "Claude Code";
  if (harness === "codex") return "Codex";
  return "OpenCode";
}

const tomlString = (value: string) => JSON.stringify(value);

function tomlArray(values: string[]) {
  return `[${values.map(tomlString).join(", ")}]`;
}

function tomlInline(values: Record<string, string>) {
  const pairs = Object.entries(values).map(([key, value]) => `${key} = ${tomlString(value)}`);
  return `{ ${pairs.join(", ")} }`;
}

/** Lines under a `[tools.name]` header. */
export function formatToolBody(spec: NormalizedMcp): string {
  const lines: string[] = [];
  if (spec.transport === "stdio") {
    lines.push(`command = ${tomlString(spec.command)}`);
    if (spec.args.length > 0) lines.push(`args = ${tomlArray(spec.args)}`);
    if (Object.keys(spec.env).length > 0) lines.push(`env = ${tomlInline(spec.env)}`);
  } else {
    lines.push(`url = ${tomlString(spec.url)}`);
    if (spec.transport === "sse") lines.push(`transport = "sse"`);
    if (Object.keys(spec.headers).length > 0) lines.push(`headers = ${tomlInline(spec.headers)}`);
  }
  if (!spec.enabled) lines.push("enabled = false");
  if (spec.agents?.length) lines.push(`agents = ${tomlArray(spec.agents)}`);
  return lines.join("\n");
}

/** Replace `[tools.name]` or append it. Other tables and comments stay. */
export function writeToolTable(toml: string, name: string, spec: NormalizedMcp): string {
  if (!NAME.test(name)) throw new Error("server name must start with a letter");
  const block = `[tools.${name}]\n${formatToolBody(spec)}\n`;
  const header = new RegExp(`^\\[tools\\.${name}\\][ \\t]*$`, "m").exec(toml);
  if (!header) {
    const gap = toml === "" || toml.endsWith("\n\n") ? "" : toml.endsWith("\n") ? "\n" : "\n\n";
    return `${toml}${gap}${block}`;
  }
  const after = toml.slice(header.index + header[0].length);
  const next = after.search(/^\[/m);
  const rest = next < 0 ? "" : after.slice(next);
  return toml.slice(0, header.index) + block + rest;
}

/** Drop `[tools.name]`. A missing table leaves the file as it was. */
export function removeToolTable(toml: string, name: string): string {
  if (!NAME.test(name)) throw new Error("server name must start with a letter");
  const header = new RegExp(`^\\[tools\\.${name}\\][ \\t]*$`, "m").exec(toml);
  if (!header) return toml;
  const after = toml.slice(header.index + header[0].length);
  const next = after.search(/^\[/m);
  const rest = next < 0 ? "" : toml.slice(header.index + header[0].length + next);
  return `${toml.slice(0, header.index)}${rest}`.replace(/\n{3,}/g, "\n\n");
}

/** Shell line for the agent's own sign-in. The URL is quoted. No header or token is included. */
export function mcpSignInPlan(
  harness: "claude" | "codex" | "opencode",
  name: string,
  url: string | undefined,
  transport: "http" | "sse",
): { line?: string; hint: string } {
  if (!NAME.test(name)) return { hint: "This server name cannot be used in a sign-in command." };
  const quoted = url ? `'${url.replace(/'/g, `'\\''`)}'` : undefined;
  if (harness === "claude") {
    const line = quoted ? `claude mcp add --transport ${transport} ${name} ${quoted}` : undefined;
    return { line, hint: "Sign in in the agent terminal. After the server is added, run /mcp in Claude." };
  }
  if (harness === "codex") {
    const line = quoted
      ? `codex mcp add ${name} --url ${quoted} && codex mcp login ${name}`
      : `codex mcp login ${name}`;
    return { line, hint: "Sign in in the agent terminal. Codex opens a browser for codex mcp login." };
  }
  return {
    line: `opencode mcp auth ${name}`,
    hint: "Sign in in the agent terminal. OpenCode stores the login itself.",
  };
}

/** Every `${NAME}` used by a server, for the settings status line. */
export function specSecrets(spec: NormalizedMcp): string[] {
  const values = spec.transport === "stdio" ? Object.values(spec.env) : Object.values(spec.headers);
  return [...new Set(values.flatMap(secretRefs))];
}
