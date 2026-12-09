import type {
  McpServer,
  RequestPermissionOutcome,
  RequestPermissionRequest,
  SessionUpdate,
} from "@agentclientprotocol/sdk";
import { type AccessGrant, accessDirectories, withCodexAccess } from "../access.js";
import type { Keys } from "../models/keys.js";
import type { Spend, SpendStatus } from "../models/spend.js";
import type { LoginStatus } from "../protocol.js";
import type { Trace } from "../trace.js";
import { prepareSessionEnv } from "./login.js";
import type { PermissionLevel, PermissionMode } from "./permission-policy.js";
import type { AgentHarness } from "./providers.js";
import type { AgentSpec } from "./registry.js";
import { type AgentSession, acpModeId, opencodeAccessEnv, startSession } from "./session.js";

export type { AgentSession };

/** What a launch needs. The chat and the channel both call `launchAgent`. */
export type LaunchRequest = {
  /** Roster name or `[agents.*]` name. Shown in a missing-key error. Not used to guess the harness. */
  name: string;
  spec: AgentSpec;
  /**
   * Roster harness. Plan login and `CODEX_CONFIG` use this: a member named Theory can still be Codex.
   * Omitted only for the echo agent, which has no harness.
   */
  harness?: AgentHarness;
  cwd: string;
  env?: Record<string, string>;
  trace: Trace;
  keys?: Keys;
  planLogins?: () => Promise<LoginStatus[]>;
  mcpServers: McpServer[];
  sessionMeta?: Record<string, unknown>;
  /**
   * Wins over `spec.env` for these names. The profile uses this for `CODEX_CONFIG` and
   * `OPENCODE_CONFIG_CONTENT` so a per-agent prompt does not replace the shared model config.
   */
  envOverrides?: Record<string, string>;
  onUpdate: (update: SessionUpdate) => void;
  /** Harness stderr, for the saved transcript. It still reaches the core's stderr either way. */
  onStderr?: (text: string) => void;
  /** One MCP server after filtering. A skip is also a trace event. */
  onMcp?: (server: { name: string; result: "started" | "skipped"; reason?: string }) => void;
  onPermission: (request: RequestPermissionRequest) => Promise<RequestPermissionOutcome>;
  /** This member's mode. Mapped onto the harness's ACP mode when that harness has one. */
  mode?: PermissionMode;
  /** Project access level. Full access selects the harness bypass and auto-approves leftover prompts. */
  level?: PermissionLevel;
  /** Ask and Plan refuse client-side writes. Omitted means the session does not gate them. */
  writesAllowed?: () => boolean;
  /** Full access in Agent may read and write outside the project through the client. */
  outsideAllowed?: () => boolean;
  /**
   * Extra read folders, read at launch for the harness and again on each client read.
   * The project folder is the cwd and is not in this grant.
   */
  access?: () => AccessGrant;
};

/** Refuse the turn when the project is at its OpenRouter cap. No provider means nothing to meter. */
export async function guardSpend(spec: AgentSpec | undefined, spend?: Spend) {
  if (!spec?.provider || !spend) return;
  await spend.guard();
}

/** Record spend after a turn that used a provider. A failed reading does not fail the turn. */
export async function traceSpend(
  agent: string,
  spec: AgentSpec | undefined,
  spend: Spend | undefined,
  trace: Trace,
) {
  if (!spec?.provider || !spend) return;
  const status: SpendStatus | undefined = await spend.read().catch(() => undefined);
  if (status) trace.record({ agent, kind: "budget", ...status });
}

/**
 * Start one ACP session. Credentials come from `prepareSessionEnv` (plan login, else the API key).
 * The spend cap is the caller's, once per turn, so a launch is not checked twice.
 */
export async function launchAgent(request: LaunchRequest): Promise<AgentSession> {
  const harness = request.harness ?? request.spec.harness;
  let env = request.env;
  let omit: string[] | undefined;
  if (harness) {
    const logins = (await request.planLogins?.()) ?? [];
    const found = request.spec.provider ? await request.keys?.find(request.spec.provider) : undefined;
    const auth = prepareSessionEnv({
      harness,
      agent: request.name,
      spec: request.spec,
      logins,
      key: found?.key,
    });
    if (found && Object.values(auth.env).includes(found.key)) request.trace.addSecret(found.key);
    env = { ...request.env, ...auth.env };
    omit = auth.omit;
  }
  const level = request.level ?? "default";
  const modeId = request.mode ? acpModeId(harness, request.mode, level) : undefined;
  const grant = request.access?.();
  const directories = accessDirectories(grant);
  // Codex reads this before ACP `session/set_mode`. OpenCode's permission config wins over a toml env.
  const envOverrides: Record<string, string> = {
    ...request.envOverrides,
    ...(harness === "codex" && modeId ? { INITIAL_AGENT_MODE: modeId } : {}),
    // Claude's auto-memory writes outside `.lilac/memory`. Lilac's memory is the one other agents see.
    ...(harness === "claude-code" ? { CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" } : {}),
  };
  // Extra folders become Codex writable roots. Reads are already allowed by its sandbox.
  if (harness === "codex" && directories.length > 0) {
    const merged = withCodexAccess(envOverrides.CODEX_CONFIG ?? request.spec.env?.CODEX_CONFIG, directories);
    if (merged) envOverrides.CODEX_CONFIG = merged;
  }
  Object.assign(
    envOverrides,
    opencodeAccessEnv(
      harness,
      request.mode,
      level,
      envOverrides.OPENCODE_CONFIG_CONTENT ?? request.spec.env?.OPENCODE_CONFIG_CONTENT,
      grant,
    ),
  );
  return startSession(request.spec, {
    cwd: request.cwd,
    env,
    envOverrides: Object.keys(envOverrides).length > 0 ? envOverrides : undefined,
    omitEnv: omit,
    mcpServers: request.mcpServers,
    onMcp: (server) => {
      if (server.result === "skipped")
        request.trace.record({
          agent: request.name,
          kind: "mcp",
          name: server.name,
          reason: server.reason ?? "",
        });
      request.onMcp?.(server);
    },
    sessionMeta: request.sessionMeta,
    onUpdate: request.onUpdate,
    onStderr: request.onStderr,
    onPermission: request.onPermission,
    modeId,
    writesAllowed: request.writesAllowed,
    outsideAllowed: request.outsideAllowed,
    access: request.access,
  });
}
