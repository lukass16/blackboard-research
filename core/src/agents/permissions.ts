import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  PermissionOption,
  RequestPermissionOutcome,
  RequestPermissionRequest,
  ToolCallUpdate,
} from "@agentclientprotocol/sdk";
import { grantOf, readAccess } from "../access.js";
import type { ProjectConfig } from "../project.js";
import type { Trace } from "../trace.js";
import {
  isLegacyPermissionMode,
  judgePermission,
  mcpIdentity,
  modeAllowsEdits,
  type PermissionLevel,
  type PermissionMode,
  parsePermissionMode,
  permissionLevelFromConfig,
  permissionModeFromConfig,
} from "./permission-policy.js";

// Prefer "once" so the agent asks again next time and the policy can still refuse a later command.
const allowKinds = ["allow_once", "allow_always"] as const;
const denyKinds = ["reject_once", "reject_always"] as const;

type Waiting = {
  agent: string;
  options: PermissionOption[];
  key?: string;
  leavesPlan?: boolean;
  resolve: (outcome: RequestPermissionOutcome) => void;
};

/** Project the policy reads and, when the user changes mode, writes. */
export type PermissionProject = {
  root: string;
  config: ProjectConfig;
};

/**
 * Approve or deny while an ACP turn waits.
 * The policy runs first. An allow returns without a card. An ask is the same prompt as before.
 */
export class Permissions {
  /** Project default. A member override, or a headless force, wins in `modeFor`. */
  private projectMode: PermissionMode;
  /** Project access level. A headless force wins in `level`. */
  private projectLevel: PermissionLevel;
  /** Headless `--permissions` for this process. It does not rewrite the project files. */
  private forced: PermissionMode | undefined;
  private forcedLevel: PermissionLevel | undefined;
  private readonly memberModes = new Map<string, PermissionMode>();
  private readonly always = new Set<string>();
  private readonly waiting = new Map<string, Waiting>();
  // Load remembered allows before the first decision, then writes, in order.
  private queue: Promise<void> = Promise.resolve();
  /** An approved plan moved this member to `agent`. The core pushes that to the session and the composer. */
  onLeavePlan?: (agent: string) => void;

  constructor(
    private readonly trace: Trace,
    private readonly project: PermissionProject,
    // Kept so existing call sites can still pass a process env. Defaults no longer read it.
    _env: NodeJS.ProcessEnv = process.env,
  ) {
    // A bad `[access]` scope fails here, with the permissions table, before a turn starts.
    readAccess(project.config.access, project.root);
    const stored = project.config.permissions?.mode;
    this.projectMode = permissionModeFromConfig(stored);
    this.projectLevel = permissionLevelFromConfig(project.config.permissions?.level);
    // `auto` and `accept-edits` become `agent` on disk, so the file matches the mode in memory.
    if (isLegacyPermissionMode(stored)) {
      this.project.config.permissions = { ...this.project.config.permissions, mode: this.projectMode };
      this.enqueue(() => this.writeMode(this.projectMode));
    }
    this.enqueue(() => this.loadSaved());
  }

  /** The mode the chat shows when no member is named, and the fallback for a new member. */
  get mode() {
    return this.forced ?? this.projectMode;
  }

  /** Default still asks for risky work. Full never asks. Ask and Plan ignore this for edits. */
  get level() {
    return this.forcedLevel ?? this.projectLevel;
  }

  /** This member's mode: a headless force, then their saved mode, then the project default. */
  modeFor(agent?: string) {
    if (this.forced) return this.forced;
    if (agent) {
      const own = this.memberModes.get(agent);
      if (own) return own;
    }
    return this.projectMode;
  }

  /** Adapter `session/request_permission`. Allowed work never reaches the chat. */
  async decide(agent: string, request: RequestPermissionRequest): Promise<RequestPermissionOutcome> {
    await this.queue;
    const judged = judgePermission(request.toolCall, {
      mode: this.modeFor(agent),
      level: this.level,
      root: this.project.root,
      always: this.always,
      access: grantOf(readAccess(this.project.config.access, this.project.root)),
    });
    if (judged.verdict === "allow" || judged.verdict === "deny") {
      const optionId = selectOption(request.options, judged.verdict === "allow");
      return optionId ? { outcome: "selected", optionId } : { outcome: "cancelled" };
    }
    return this.ask(agent, permissionTitle(request.toolCall), request.options, judged.key, judged.leavesPlan);
  }

  ask(agent: string, title: string, options: PermissionOption[], key?: string, leavesPlan?: boolean) {
    const id = randomUUID();
    // The pane renders this row as the prompt; `respond` unblocks the turn.
    this.trace.record({ agent, kind: "permission", id, title });
    return new Promise<RequestPermissionOutcome>((resolve) => {
      this.waiting.set(id, { agent, options, key, leavesPlan, resolve });
    });
  }

  /** A sandboxed process wants a host the allowlist does not cover. True lets the connection through. */
  async askNetwork(host: string, port?: number) {
    await this.queue;
    // A host prompt is not an edit. Full access never asks, including while Ask or Plan is selected.
    if (this.level === "full") return true;
    const target = port ? `${host}:${port}` : host;
    const key = `network:${target}`;
    if (this.always.has(key)) return true;
    const outcome = await this.ask(
      "network",
      `reach ${target}`,
      [
        { optionId: "allow", name: "Allow", kind: "allow_once" },
        { optionId: "deny", name: "Deny", kind: "reject_once" },
      ],
      key,
    );
    return outcome.outcome === "selected" && outcome.optionId === "allow";
  }

  /** Stop answered the open prompts for this agent, so the turn is not stuck on a card. */
  cancelAgent(agent: string) {
    for (const [id, pending] of this.waiting) {
      if (pending.agent !== agent) continue;
      this.waiting.delete(id);
      this.trace.record({ agent, kind: "decision", id, allow: false });
      pending.resolve({ outcome: "cancelled" });
    }
  }

  /** `always` remembers this prompt's subject for the project, then approves. */
  respond(id: string, allow: boolean, always = false) {
    const pending = this.waiting.get(id);
    if (!pending) return;
    this.waiting.delete(id);
    this.trace.record({ agent: pending.agent, kind: "decision", id, allow });
    if (allow && always && pending.key) this.remember(pending.key);
    // Approving the plan is the user picking Agent for this member, so its first edit is judged as Agent.
    if (allow && pending.leavesPlan) {
      void this.setMode("agent", true, pending.agent);
      this.onLeavePlan?.(pending.agent);
    }
    const optionId = selectOption(pending.options, allow);
    // An option the agent did not offer cannot be approved; cancel instead.
    pending.resolve(optionId ? { outcome: "selected", optionId } : { outcome: "cancelled" });
  }

  /**
   * Project access level. `persist` writes `[permissions] level` in lilac.toml.
   * `persist: false` forces it for this process and leaves the file alone.
   */
  async setLevel(level: PermissionLevel, persist: boolean) {
    this.forcedLevel = persist ? undefined : level;
    this.projectLevel = level;
    this.project.config.permissions = { ...this.project.config.permissions, level };
    // A card already on screen was judged at the old level. Full access answers it.
    if (level === "full") this.approveWaiting();
    if (!persist) return;
    await this.enqueue(() => this.writeField("level", level));
  }

  /**
   * Live mode. With `agent`, this member only: `persist` writes `.lilac/permissions.json`.
   * Without `agent`, the project default. `persist` writes `[permissions] mode` in lilac.toml.
   * `persist: false` forces that mode for every member until the process exits.
   */
  /** A rename keeps this member's mode. The old key is not a second member. */
  async renameMember(from: string, to: string) {
    if (from === to) return;
    const mode = this.memberModes.get(from);
    if (!mode) return;
    this.memberModes.delete(from);
    this.memberModes.set(to, mode);
    await this.enqueue(() => this.writeSaved());
  }

  async setMode(mode: PermissionMode, persist: boolean, agent?: string) {
    if (agent) {
      this.memberModes.set(agent, mode);
      if (persist) await this.enqueue(() => this.writeSaved());
      return;
    }
    this.forced = persist ? undefined : mode;
    this.projectMode = mode;
    this.project.config.permissions = { ...this.project.config.permissions, mode };
    if (!persist) return;
    await this.enqueue(() => this.writeMode(mode));
  }

  /** Settles remembered-allow writes. Tests read `.lilac/permissions.json` after this. */
  flush() {
    return this.queue;
  }

  /** In-flight cards that full access would not have shown. Ask and Plan still refuse their own. */
  private approveWaiting() {
    for (const [id, pending] of this.waiting) {
      if (pending.agent !== "network" && !modeAllowsEdits(this.modeFor(pending.agent))) continue;
      this.waiting.delete(id);
      this.trace.record({ agent: pending.agent, kind: "decision", id, allow: true });
      const optionId = selectOption(pending.options, true);
      pending.resolve(optionId ? { outcome: "selected", optionId } : { outcome: "cancelled" });
    }
  }

  private remember(key: string) {
    this.always.add(key);
    void this.enqueue(() => this.writeSaved());
  }

  private enqueue(task: () => Promise<void>) {
    this.queue = this.queue.then(task, task);
    return this.queue;
  }

  private async loadSaved() {
    const text = await readFile(this.alwaysFile(), "utf8").catch(() => "");
    if (!text) return;
    let parsed: { always?: unknown; modes?: unknown };
    try {
      parsed = JSON.parse(text) as { always?: unknown; modes?: unknown };
    } catch {
      return;
    }
    if (Array.isArray(parsed.always)) {
      for (const key of parsed.always) if (typeof key === "string" && key) this.always.add(key);
    }
    // Per-member modes live next to the remembered allows. An old name is read as the new one.
    if (!parsed.modes || typeof parsed.modes !== "object" || Array.isArray(parsed.modes)) return;
    let legacy = false;
    for (const [agent, value] of Object.entries(parsed.modes)) {
      const mode = parsePermissionMode(value);
      if (!agent || !mode) continue;
      if (isLegacyPermissionMode(value)) legacy = true;
      this.memberModes.set(agent, mode);
    }
    if (legacy) await this.writeSaved();
  }

  private async writeSaved() {
    const file = this.alwaysFile();
    await mkdir(path.dirname(file), { recursive: true });
    const modes = Object.fromEntries([...this.memberModes].sort(([a], [b]) => a.localeCompare(b)));
    const body = {
      always: [...this.always].sort(),
      ...(Object.keys(modes).length > 0 ? { modes } : {}),
    };
    await writeFile(file, `${JSON.stringify(body, null, 2)}\n`);
  }

  private async writeMode(mode: PermissionMode) {
    await this.writeField("mode", mode);
  }

  private async writeField(key: "mode" | "level", value: string) {
    const file = path.join(this.project.root, "lilac.toml");
    const current = await readFile(file, "utf8").catch(() => "");
    await writeFile(file, writePermissionField(current, key, value));
  }

  private alwaysFile() {
    return path.join(this.project.root, ".lilac", "permissions.json");
  }
}

/** Rewrite `mode` under `[permissions]`, leaving comments and other tables as written. */
export function writePermissionMode(toml: string, mode: PermissionMode) {
  return writePermissionField(toml, "mode", mode);
}

/** Rewrite one key under `[permissions]`, leaving the other key, comments, and other tables as written. */
export function writePermissionField(toml: string, key: "mode" | "level", value: string) {
  const line = `${key} = "${value}"`;
  const header = /^\[permissions\][ \t]*$/m.exec(toml);
  if (!header) {
    const gap = toml === "" || toml.endsWith("\n\n") ? "" : toml.endsWith("\n") ? "\n" : "\n\n";
    return `${toml}${gap}[permissions]\n${line}\n`;
  }
  const start = header.index + header[0].length;
  const rest = toml.slice(start);
  const nextHeader = rest.search(/^\[/m);
  const body = nextHeader < 0 ? rest : rest.slice(0, nextHeader);
  const keyLine = new RegExp(`^${key}[ \\t]*=[ \\t]*\\S+`, "m");
  const replaced = keyLine.test(body)
    ? body.replace(keyLine, line)
    : `\n${line}${body.startsWith("\n") ? body : `\n${body}`}`;
  return toml.slice(0, start) + replaced + (nextHeader < 0 ? "" : rest.slice(nextHeader));
}

// In kind order, not list order: Claude lists "clear context and use auto mode" before
// "manually approve edits" (`allow_once`) for a plan, and only the latter keeps this policy in charge.
function selectOption(options: PermissionOption[], allow: boolean) {
  const kinds = allow ? allowKinds : denyKinds;
  return kinds.map((kind) => options.find((option) => option.kind === kind)).find(Boolean)?.optionId;
}

/** One line for the pane: what the agent wants to run or edit. An MCP card names the server and the tool. */
export function permissionTitle(toolCall: ToolCallUpdate) {
  const mcp = mcpIdentity(toolCall);
  if (mcp) return clip(`${mcp.server}: ${mcp.tool}`);
  const headline = toolCall.title ?? toolCall.name ?? toolCall.kind ?? "this action";
  const detail = toolDetail(toolCall);
  if (!detail || headline.includes(detail)) return clip(headline);
  return clip(`${headline}: ${detail}`);
}

function toolDetail(toolCall: ToolCallUpdate) {
  const input = toolCall.rawInput;
  if (input && typeof input === "object") {
    const record = input as Record<string, unknown>;
    for (const key of ["command", "file_path", "filepath", "filePath", "path"]) {
      const value = record[key];
      if (typeof value === "string" && value.trim()) return value.trim();
    }
  }
  return toolCall.locations?.[0]?.path;
}

function clip(text: string) {
  const oneLine = text.replace(/\s+/g, " ").trim();
  return oneLine.length > 180 ? `${oneLine.slice(0, 180)}…` : oneLine;
}
