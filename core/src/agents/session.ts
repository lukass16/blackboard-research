import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable, Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import type * as acp from "@agentclientprotocol/sdk";
import {
  type AccessGrant,
  accessDirectories,
  mergeOpenCodeAccess,
  pathGranted,
  resolveReadable,
} from "../access.js";
import { blocksForAgent, type PromptFileBlock } from "../attachment-prompt.js";
import { directoryLinkTargets, resolveInProject } from "../project.js";
import { filterMcpServers } from "./mcp.js";
import type { PermissionLevel, PermissionMode } from "./permission-policy.js";
import type { AgentHarness } from "./providers.js";
import type { AgentSpec } from "./registry.js";

/**
 * ACP `modeId` for this harness, when it has session modes.
 * Ask and Plan stay read-only even at full access: Claude stays on `default` or `plan`
 * (`bypassPermissions` would edit), and Codex stays on `read-only`.
 * Agent at the default level stays on Claude `default` and Codex `agent`, so a risky
 * command still reaches our policy. `acceptEdits` would skip an edit prompt and still
 * ask for a shell command such as `rm -rf`, which is the card people kept seeing.
 * Agent at full access is Claude `bypassPermissions` and Codex `agent-full-access`
 * (approval policy never, danger-full-access sandbox). OpenCode has no session mode.
 */
export function acpModeId(
  harness: AgentHarness | undefined,
  mode: PermissionMode,
  level: PermissionLevel = "default",
): string | undefined {
  if (harness === "claude-code") {
    if (mode === "plan") return "plan";
    if (mode === "agent" && level === "full") return "bypassPermissions";
    return "default";
  }
  if (harness === "codex") {
    if (mode !== "agent") return "read-only";
    return level === "full" ? "agent-full-access" : "agent";
  }
  return undefined;
}

/**
 * Whether every live session is already in `desired`.
 * No live session means the next launch will take the level, so there is nothing to warn about.
 */
export function liveBypass(
  desired: string | undefined,
  live: readonly (string | undefined)[],
): boolean | undefined {
  if (!desired) return undefined;
  const modes = live.filter((id): id is string => typeof id === "string");
  if (modes.length === 0) return undefined;
  return modes.every((id) => id === desired);
}

/**
 * OpenCode reads `permission` from its config when the process starts. It has no `session/set_mode`.
 * Full access in Agent sets `permission` to `allow`. A granted folder allows a read there and still
 * asks before a write. Returns nothing at the default level when the grant is only the project.
 */
export function opencodeAccessEnv(
  harness: AgentHarness | undefined,
  mode: PermissionMode | undefined,
  level: PermissionLevel,
  current: string | undefined,
  access?: AccessGrant,
): Record<string, string> | undefined {
  if (harness !== "opencode" || !mode) return undefined;
  const next = mergeOpenCodeAccess(current, mode, level, access);
  if (!next) return undefined;
  return { OPENCODE_CONFIG_CONTENT: next };
}

function advertisedMode(preferred: string | undefined, available: { id: string }[] | undefined) {
  if (!preferred || !available?.some((mode) => mode.id === preferred)) return undefined;
  return preferred;
}

// `src/agents/*.ts` and `dist/agents/*.js` are both two directories below the core package.
const coreBin = fileURLToPath(new URL("../../node_modules/.bin/", import.meta.url));

/**
 * Starts an agent process and opens one ACP session with it. lilac is the ACP client:
 * prompts go in, `session/update`s come back, and file access stays inside the project.
 */
export async function startSession(
  spec: AgentSpec,
  {
    cwd,
    mcpServers,
    sessionMeta,
    onUpdate,
    onPermission,
    modeId,
    writesAllowed,
    outsideAllowed,
    access,
    env: sessionEnv,
    envOverrides,
    omitEnv,
    onMcp,
    onStderr,
  }: {
    cwd: string;
    mcpServers: acp.McpServer[];
    // Claude reads the writing guide from here. Other agents ignore it.
    sessionMeta?: Record<string, unknown>;
    onUpdate: (update: acp.SessionUpdate) => void;
    onPermission: (request: acp.RequestPermissionRequest) => Promise<acp.RequestPermissionOutcome>;
    /** ACP mode id to apply when the agent advertises it. Absent for harnesses with no modes. */
    modeId?: string;
    /** Ask and Plan refuse client-side writes. Read live, so a mid-chat switch takes effect. */
    writesAllowed?: () => boolean;
    /** Full access in Agent may read and write outside the project. Ask and Plan never set this. */
    outsideAllowed?: () => boolean;
    /**
     * Extra folders, read live. Claude and Codex receive them as ACP `additionalDirectories`
     * (Claude Code's `--add-dir`). A read of one is allowed. A write still is not.
     */
    access?: () => AccessGrant;
    /** Project Python (`PATH`, `VIRTUAL_ENV`). Omitted when the project has no environment. */
    env?: Record<string, string>;
    /**
     * Applied after `spec.env`, so the session mode wins over a toml env for these names.
     * Codex reads `INITIAL_AGENT_MODE` before the first `session/set_mode`.
     */
    envOverrides?: Record<string, string>;
    /**
     * Names to drop from the child environment (a shell API key, when a plan login is in use).
     * An entry in the agent's own `env` is kept: that table is an explicit choice.
     */
    omitEnv?: string[];
    /** A remote server the agent did not advertise. The reason names the transport, never a secret. */
    /** Each MCP server after capability filtering: handed to the harness, or left out, with the reason. */
    onMcp?: (server: { name: string; result: "started" | "skipped"; reason?: string }) => void;
    /** Each chunk the harness writes to stderr. */
    onStderr?: (text: string) => void;
  },
) {
  // The SDK is loaded with the first session, not when a project opens. It loads while the agent starts.
  const loadingSdk = import("@agentclientprotocol/sdk");
  // Working directory is the project folder: the agent acts on this machine, in this tree.
  const childEnv: Record<string, string | undefined> = {
    ...process.env,
    ...sessionEnv,
    ...spec.env,
    ...envOverrides,
  };
  // Discover this folder's git. A GIT_DIR inherited from whoever started the core would pin another repo.
  delete childEnv.GIT_DIR;
  delete childEnv.GIT_WORK_TREE;
  for (const name of omitEnv ?? []) {
    if (spec.env && name in spec.env) continue;
    delete childEnv[name];
  }
  const child = spawn(resolveCommand(spec.command), spec.args ?? [], {
    cwd,
    // Project Python, then lilac.toml `env` (model, base URL). `envOverrides` is the session mode, last.
    env: childEnv,
    stdio: ["pipe", "pipe", "pipe"],
    // Its own process group, so closing it also ends what a launcher script started (`opencode` is a
    // shell script around a binary). A process still running when the core exits is ended the same way.
    detached: process.platform !== "win32",
  });
  // Harness stderr still reaches the core's stderr. A saved transcript keeps it too.
  child.stderr?.on("data", (chunk: Buffer) => {
    process.stderr.write(chunk);
    onStderr?.(chunk.toString());
  });
  // A missing binary emits `error`. With no listener Node exits the core. Fail this turn instead.
  let rejectSpawn: ((error: Error) => void) | undefined;
  const spawnFailed = new Promise<never>((_, reject) => {
    rejectSpawn = reject;
  });
  // The SDK may still be loading when a missing binary fails, so the failure waits unhandled for a moment.
  spawnFailed.catch(() => {});
  child.on("error", (error) => {
    const wrapped = error instanceof Error ? error : new Error(String(error));
    rejectSpawn?.(wrapped);
  });
  const endGroup = () => {
    try {
      if (child.pid) process.kill(process.platform === "win32" ? child.pid : -child.pid, "SIGTERM");
    } catch {}
  };
  process.once("exit", endGroup);
  const sdk = await loadingSdk;
  const connection = sdk
    .client({ name: "lilac" })
    .onNotification("session/update", ({ params }) => onUpdate(params.update))
    // The turn stays paused until the pane approves or denies.
    .onRequest("session/request_permission", async ({ params }) => ({
      outcome: await onPermission(params),
    }))
    // Some agents apply edits through the client. Both stay inside the project.
    .onRequest("fs/read_text_file", async ({ params }) => ({
      content: await readProjectFile(
        cwd,
        params.path,
        params.line,
        params.limit,
        outsideAllowed?.() ?? false,
        access?.(),
      ),
    }))
    .onRequest("fs/write_text_file", async ({ params }) => {
      // The policy's edit gate, for agents that write through the client instead of a tool call.
      if (writesAllowed && !writesAllowed()) {
        throw sdk.RequestError.invalidParams({}, "This mode does not edit files");
      }
      await writeProjectFile(cwd, params.path, params.content, outsideAllowed?.() ?? false);
      return {};
    })
    .connect(sdk.ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout) as ReadableStream));

  try {
    const opened = (async () => {
      const initialized = await connection.agent.request("initialize", {
        protocolVersion: sdk.PROTOCOL_VERSION,
        clientCapabilities: { fs: { readTextFile: true, writeTextFile: true } },
      });
      // Stdio always goes. HTTP and SSE go only when this process advertised them.
      const filtered = filterMcpServers(mcpServers, initialized.agentCapabilities?.mcpCapabilities);
      for (const server of filtered.sent) onMcp?.({ name: server.name, result: "started" });
      for (const skip of filtered.skipped)
        onMcp?.({ name: skip.name, result: "skipped", reason: skip.reason });
      // Extra folders, when this agent says it understands them. `additionalRoots` is the older name
      // Claude Code and Codex still read. The project cwd stays the working directory.
      // Directory links the tree shows as folders count too. Claude realpaths them and blocks the target otherwise.
      const directories = [...new Set([...accessDirectories(access?.()), ...directoryLinkTargets(cwd)])];
      const supportsDirectories =
        initialized.agentCapabilities?.sessionCapabilities?.additionalDirectories != null;
      const meta = {
        ...sessionMeta,
        ...(directories.length > 0 ? { additionalRoots: directories } : {}),
      };
      const session = await connection.agent.request("session/new", {
        cwd,
        mcpServers: filtered.sent,
        ...(Object.keys(meta).length > 0 ? { _meta: meta } : {}),
        ...(supportsDirectories && directories.length > 0 ? { additionalDirectories: directories } : {}),
      });
      return { session, initialized };
    })();
    // If the spawn error wins the race, `opened` may still reject. That rejection is already handled.
    void opened.catch(() => {});
    const { session, initialized } = await Promise.race([opened, spawnFailed]);
    const sessionId = session.sessionId;
    // The models this account can run, as the harness itself lists them (Codex reads its app server).
    const modelOption = session.configOptions?.find((option) => option.category === "model");
    const models = modelOption?.type === "select" ? flattenSelect(modelOption.options) : [];
    const currentId = modelOption?.type === "select" ? String(modelOption.currentValue) : undefined;
    // Claude Code's "default" is an alias; its label says which model that is.
    const currentModel = currentId === "default" ? models.find((m) => m.id === "default")?.name : currentId;
    const effortOption = session.configOptions?.find((option) => option.category === "thought_level");
    const currentEffort = effortOption?.type === "select" ? String(effortOption.currentValue) : undefined;
    const available = session.modes?.availableModes;
    // Image blocks only when the agent said it can take them. Paths in the text still work.
    const supportsImages = initialized.agentCapabilities?.promptCapabilities?.image === true;
    // Later process errors must not reject this settled race. The listener stays so Node does not exit.
    rejectSpawn = undefined;
    // The mode the process actually accepted. The composer uses this when Full access did not stick.
    let appliedModeId: string | undefined;
    const applyMode = async (next: string | undefined) => {
      const chosen = advertisedMode(next, available);
      // No advertised mode: this harness has nothing to switch. The policy still applies.
      if (!chosen) return false;
      await connection.agent.request("session/set_mode", { sessionId, modeId: chosen });
      appliedModeId = chosen;
      return true;
    };
    await applyMode(modeId);
    return {
      id: sessionId,
      models,
      currentModel,
      currentEffort,
      supportsImages,
      /** ACP mode last accepted. Absent when this harness advertises none. */
      modeId: () => appliedModeId,
      // `context` is what the providers chose to attach to this turn (the project map, for one).
      // `files` are image blocks and PDF references for this turn.
      prompt: (text: string, context: PromptContext[] = [], files: PromptFileBlock[] = []) =>
        connection.agent.request("session/prompt", {
          sessionId,
          // Image and PDF blocks are ACP content. The spread does not narrow to that union.
          prompt: [
            ...promptWithContext(text, context),
            ...blocksForAgent(files, supportsImages),
          ] as acp.ContentBlock[],
        }),
      // Mid-conversation. False when the agent did not advertise this id.
      setMode: (next: string) => applyMode(next),
      // Fire-and-forget. The agent ends the prompt with a cancelled stop, then the turn goes idle.
      cancel: () => connection.agent.notify("session/cancel", { sessionId }),
      // Drop the process so a failed turn is not reused.
      close: () => {
        child.stdin?.destroy();
        process.off("exit", endGroup);
        endGroup();
      },
    };
  } catch (error) {
    process.off("exit", endGroup);
    endGroup();
    throw error;
  }
}

/** Select options as `{ id, name }`, groups flattened. */
function flattenSelect(options: acp.SessionConfigSelectOptions): Array<{ id: string; name: string }> {
  return options.flatMap((option) =>
    "options" in option ? flattenSelect(option.options) : [{ id: option.value, name: option.name }],
  );
}

export type AgentSession = Awaited<ReturnType<typeof startSession>>;

/** One provider's text for a turn, and the URI it is attached under. */
export type PromptContext = { uri: string; text: string };

/** User text, then each context as an embedded resource the agent can cite or re-read. */
export function promptWithContext(text: string, context: PromptContext[]): acp.ContentBlock[] {
  return [
    { type: "text", text },
    ...context.map(
      ({ uri, text }): acp.ContentBlock => ({
        type: "resource",
        resource: { uri, mimeType: "text/markdown", text },
      }),
    ),
  ];
}

/** Bare command names installed with the core (`claude-agent-acp`, `opencode`) resolve from its `node_modules`. */
function resolveCommand(command: string) {
  if (command.includes(path.sep)) return command;
  const local = path.join(coreBin, command);
  return existsSync(local) ? local : command;
}

/**
 * Agent file reads stay inside the project, symlinks included.
 * Full access may pass `outside`. A grant may name more folders, still read-only here.
 */
export async function readProjectFile(
  root: string,
  requested: string,
  line?: number | null,
  limit?: number | null,
  outside = false,
  grant?: AccessGrant,
) {
  let file: string;
  if (outside) file = resolveOutside(root, requested);
  else {
    try {
      file = (await resolveInProject(root, requested)).file;
    } catch (error) {
      // Inside the project, the project check stands. A granted folder is the only other read.
      if (!grant || !pathGranted(grant, root, requested)) throw error;
      file = await resolveReadable(root, requested, grant);
    }
  }
  const text = await readFile(file, "utf8");
  if (line == null && limit == null) return text;
  const lines = text.split("\n");
  const start = Math.max((line ?? 1) - 1, 0);
  return lines.slice(start, limit != null ? start + limit : undefined).join("\n");
}

/** Agent file writes stay inside the project. Full access may pass `outside` and overwrite that path. */
export async function writeProjectFile(root: string, requested: string, content: string, outside = false) {
  const file = outside ? resolveOutside(root, requested) : (await resolveInProject(root, requested)).file;
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content);
}

/** An absolute path the user opted into. Still refuses a null byte. */
function resolveOutside(root: string, requested: string) {
  if (!requested || requested.includes("\0")) throw new Error(`Refused path: ${requested}`);
  return path.resolve(root, requested);
}
