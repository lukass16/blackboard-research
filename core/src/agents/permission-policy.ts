import { realpathSync } from "node:fs";
import path from "node:path";
import type { ToolCallUpdate } from "@agentclientprotocol/sdk";
import { type AccessGrant, pathGranted } from "../access.js";
import { directoryLinkTargets, isInside } from "../project.js";
import { findWalksMachine, judgeShell } from "./readonly-shell.js";

/**
 * How much an agent may do before the chat is asked.
 * `ask` allows a read inside the project. Anything else is a card, not a silent refusal.
 * `plan` is the same gate. The agent writes a plan and edits nothing until the user allows it.
 * Its request to leave plan mode (Claude's ExitPlanMode) is a card; Approve switches that member to `agent`.
 * `agent` allows edits and commands inside the project, and still asks for a path outside
 * that tree or a destructive command. A read in a granted folder, or anywhere on the machine
 * when `[access] scope` is `machine`, is allowed with no card. Credential folders still ask.
 * A read-only shell command is allowed even outside.
 * A fresh project, with no saved mode, is `agent` at `full` access in every build: dev and packaged.
 * `[permissions]` in lilac.toml and a member's saved mode still win.
 * Older files say `accept-edits` or `auto`; both are `agent` now.
 *
 * This is not the access level. `level` says whether risky work still asks.
 * `default` keeps the gate above. `full` never asks while the mode is `agent`, including a
 * destructive command or a path outside the project. Ask and Plan still show a card for an edit.
 */
export type PermissionMode = "ask" | "plan" | "agent";

export const PERMISSION_MODES = ["ask", "plan", "agent"] as const;

/** Whether the chat still asks for risky work. Separate from Ask / Plan / Agent. */
export const PERMISSION_LEVELS = ["default", "full"] as const;
export type PermissionLevel = (typeof PERMISSION_LEVELS)[number];

/** `--permissions` on the headless CLI. `allow` and `deny` answer prompts the policy still raises. */
export const CLI_PERMISSION_FLAGS = ["allow", "deny", ...PERMISSION_MODES, "accept-edits", "auto"] as const;
export type CliPermissionFlag = (typeof CLI_PERMISSION_FLAGS)[number];

export type PermissionVerdict = "allow" | "ask" | "deny";

// What an old `[permissions] mode` means now. `ask` already names the read-only mode.
const LEGACY_MODE: Record<string, PermissionMode> = {
  "accept-edits": "agent",
  auto: "agent",
};

/** What the adapter asked to do, reduced to the fields the policy cares about. */
type Action =
  | {
      class: "read" | "edit" | "delete" | "move" | "execute" | "fetch" | "switch_mode" | "other";
      paths: string[];
      command?: string;
    }
  | { class: "mcp"; server: string; tool: string; access: "read" | "write" };

export type JudgedPermission = {
  verdict: PermissionVerdict;
  /** Identity of "this" for Always allow. Same request, same key. */
  key: string;
  /** A plan-mode agent asking to start work. Approving it switches the member to `agent`. */
  leavesPlan?: boolean;
};

const PATH_FIELDS = ["path", "file_path", "filepath", "filePath", "notebook_path", "target_file", "target"];

// Commands that are hard to undo. Auto mode still asks for these.
const DESTRUCTIVE = [
  /\brm\s+(?:-[a-zA-Z]*r[a-zA-Z]*|--recursive)\b/,
  /\bgit\s+reset\s+--hard\b/,
  /\bgit\s+clean\b[^|&;]*\s-(?:[a-zA-Z]*f|--force)\b/,
  /\bgit\s+push\b[^|&;]*(?:\s-f\b|--force\b)/,
  /\bsudo\b/,
  /\bmkfs(?:\.|\s|$)/,
  /\bdd\s+if=/,
  /\b(?:shutdown|reboot|poweroff)\b/,
  /\bchmod\s+(?:-R|--recursive)\b/,
  /\bchown\s+(?:-R|--recursive)\b/,
  /\bkill\s+-9\b/,
  /\b(?:pkill|killall)\b/,
  /\bdrop\s+(?:table|database)\b/i,
];

export function parsePermissionMode(value: unknown): PermissionMode | undefined {
  if (typeof value !== "string") return undefined;
  if ((PERMISSION_MODES as readonly string[]).includes(value)) return value as PermissionMode;
  return LEGACY_MODE[value];
}

/** True when the stored string is an old mode name that should be rewritten. */
export function isLegacyPermissionMode(value: unknown): boolean {
  return typeof value === "string" && value in LEGACY_MODE;
}

/** Absent means `default`. Anything else that is not `full` is refused at the config boundary. */
export function parsePermissionLevel(value: unknown): PermissionLevel | undefined {
  if (value === undefined || value === "") return "default";
  if (typeof value === "string" && (PERMISSION_LEVELS as readonly string[]).includes(value)) {
    return value as PermissionLevel;
  }
  return undefined;
}

/** A dev run: the web dev server or the dev core. Transcripts default on here. */
export const isDev = (env: NodeJS.ProcessEnv) => env.LILAC_DEV === "1" || Boolean(env.LILAC_DEV_URL);

/** Toml wins. With no `[permissions] level`, every build is `full`. */
export function permissionLevelFromConfig(value: unknown): PermissionLevel {
  if (value === undefined || value === "") return "full";
  const level = parsePermissionLevel(value);
  if (!level) throw new Error("[permissions] level must be default or full");
  return level;
}

/** Toml wins. With no `[permissions] mode`, every build is `agent`. */
export function permissionModeFromConfig(value: unknown): PermissionMode {
  if (value === undefined || value === "") return defaultPermissionMode();
  const mode = parsePermissionMode(value);
  if (!mode) throw new Error("[permissions] mode must be ask, plan, or agent");
  return mode;
}

/** Mode for a new project, a new member, and any build that has not saved one. */
export function defaultPermissionMode(): PermissionMode {
  // Every build, not only dev. A packaged app used to fall back to ask.
  return "agent";
}

/** Ask and Plan do not edit. Agent does. */
export function modeAllowsEdits(mode: PermissionMode) {
  return mode === "agent";
}

/**
 * Headless has no card. The flag picks the same mode the chat uses.
 * `allow` is agent at full access: the policy itself approves what agent would still ask.
 * `deny` is ask at the default level. Headless denies the cards that ask still shows.
 * A bare mode stays at the default level and refuses leftover prompts, because nobody is there to click.
 * `accept-edits` and `auto` are the old names for agent. They are not full access.
 */
export function policyForCli(flag: CliPermissionFlag): {
  mode: PermissionMode;
  level: PermissionLevel;
  residual: "allow" | "deny";
} {
  if (flag === "allow") return { mode: "agent", level: "full", residual: "allow" };
  if (flag === "deny") return { mode: "ask", level: "default", residual: "deny" };
  const mode = parsePermissionMode(flag);
  if (!mode) throw new Error("--permissions must be allow, deny, ask, plan, or agent");
  return { mode, level: "default", residual: "deny" };
}

/** One decision for a fake or live adapter request. Reads inside the project never ask. */
export function judgePermission(
  toolCall: ToolCallUpdate,
  policy: {
    mode: PermissionMode;
    level?: PermissionLevel;
    root: string;
    always: ReadonlySet<string>;
    /** Extra folders, or the whole computer. Absent means the project only. */
    access?: AccessGrant;
  },
): JudgedPermission {
  const action = classify(toolCall);
  const key = subjectKey(action, policy.root);
  // A whole-disk walk is refused in every mode, including full access. It is not a card.
  if (action.class === "execute" && action.command && findWalksMachine(action.command))
    return { verdict: "deny", key };
  // Only the user ends planning, so this asks every time, even after Always allow.
  if (action.class === "switch_mode" && policy.mode === "plan")
    return { verdict: "ask", key, leavesPlan: true };
  if (policy.always.has(key)) return { verdict: "allow", key };
  // An MCP read is allowed in every mode. A write is a card in Ask and Plan, asked in Agent,
  // and auto-approved at full access. The card's key is this server and tool, not every MCP call.
  if (action.class === "mcp") {
    if (action.access === "read") return { verdict: "allow", key };
    if (!modeAllowsEdits(policy.mode)) return { verdict: "ask", key };
    if (policy.level === "full") return { verdict: "allow", key };
    return { verdict: "ask", key };
  }
  // A directory symlink is a folder in the tree. Reading it, or the real path Claude follows it to, does not ask.
  // A file symlink that leaves the project still asks, and so does an edit through either.
  const linked =
    action.class === "read" &&
    (pathsStayInside(action.paths, policy.root) || pathsInDirectoryLinks(action.paths, policy.root));
  if (linked) return { verdict: "allow", key };
  // A granted read is the same as a project read. Ask and Plan can do it. A write still cannot.
  if (action.class === "read" && policy.access && readsGranted(action.paths, policy.root, policy.access)) {
    return { verdict: "allow", key };
  }
  // Ask and Plan do not edit on their own. The card is how a refusal is shown. Full access does not skip it.
  if (!modeAllowsEdits(policy.mode)) return { verdict: "ask", key };
  // Full access auto-approves the destructive command and the outside path that default still asks about.
  if (policy.level === "full") return { verdict: "allow", key };
  if (agentAllows(action, policy.root)) return { verdict: "allow", key };
  return { verdict: "ask", key };
}

function agentAllows(action: Action, root: string): boolean {
  if (action.class === "mcp") return false;
  if (action.class === "delete" || action.class === "fetch") return false;
  if (action.class === "execute" && action.command) {
    // A proven read does not ask just because the path sits outside the project.
    const shell = judgeShell(action.command);
    if (shell === "allow") return true;
    if (shell === "ask") return false;
    if (isDestructive(action.command)) return false;
  }
  return pathsStayInside(action.paths, root);
}

function pathsStayInside(paths: string[], root: string) {
  return paths.every((raw) => pathInsideProject(root, raw));
}

/** Every path is inside the project or the grant. One stranger keeps the card. */
function readsGranted(paths: string[], root: string, access: AccessGrant) {
  if (access.scope === "project") return false;
  if (paths.length === 0) return access.scope === "machine";
  return paths.every((raw) => pathInsideProject(root, raw) || pathGranted(access, root, raw));
}

export function isDestructive(command: string) {
  const normalized = command.replace(/\s+/g, " ").trim();
  return DESTRUCTIVE.some((pattern) => pattern.test(normalized));
}

/**
 * True when `raw` resolves inside `root`, symlinks included.
 * Worktrees live at `.lilac/worktrees/` under the project, so they count as inside.
 * A relative path is resolved against the project root. `..` that leaves the root is outside.
 * The root is realpathed too. On macOS `/var` is `/private/var`, and a temp project opened
 * through that link would otherwise look outside itself.
 */
export function pathInsideProject(root: string, raw: string): boolean {
  if (!raw || raw.includes("\0")) return false;
  const expanded = raw.startsWith("~") ? path.join(home(), raw.slice(1)) : raw;
  const resolved = path.resolve(root, expanded);
  return isInside(canonicalRoot(root), canonicalize(resolved));
}

/**
 * A read of a directory symlink the tree showed when the project was scanned, including the real path
 * Claude follows it to. A link created after that scan still asks, so a session cannot symlink out.
 */
function pathsInDirectoryLinks(paths: string[], root: string): boolean {
  if (paths.length === 0) return false;
  const base = canonicalRoot(root);
  const targets = directoryLinkTargets(base);
  if (targets.length === 0) return false;
  return paths.every((raw) => {
    if (!raw || raw.includes("\0")) return false;
    const expanded = raw.startsWith("~") ? path.join(home(), raw.slice(1)) : raw;
    const canonical = canonicalize(path.resolve(root, expanded));
    return targets.some((target) => isInside(target, canonical));
  });
}

function canonicalRoot(root: string) {
  try {
    return realpathSync(root);
  } catch {
    return path.resolve(root);
  }
}

function home() {
  return process.env.HOME || process.env.USERPROFILE || "/";
}

/** Follow the longest existing prefix so a symlink that points out of the project is outside. */
function canonicalize(target: string): string {
  let cursor = target;
  const suffix: string[] = [];
  for (;;) {
    try {
      return path.join(realpathSync(cursor), ...suffix);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOENT") return target;
      const parent = path.dirname(cursor);
      if (parent === cursor) return target;
      suffix.unshift(path.basename(cursor));
      cursor = parent;
    }
  }
}

const MCP_WRITE =
  /(?:^|[_-])(?:create|update|delete|write|post|patch|insert|remove|set|move|edit|append|comment|send|upload|archive)(?:$|[_-])/i;
const MCP_READ =
  /(?:^|[_-])(?:fetch|search|get|list|read|query|find|view|retrieve|describe|lookup)(?:$|[_-])/i;

/** `mcp__server__tool`, or an explicit server and tool on `_meta`. Other tools stay ordinary. */
export function mcpIdentity(toolCall: {
  title?: string | null;
  name?: string | null;
  rawInput?: unknown;
  _meta?: Record<string, unknown> | null;
}): { server: string; tool: string } | undefined {
  const meta = record(toolCall._meta) ?? record(record(toolCall.rawInput)?._meta);
  const server = stringField(meta, "mcpServer") ?? stringField(meta, "server");
  const tool = stringField(meta, "mcpTool") ?? stringField(meta, "tool");
  if (server && tool) return { server, tool };
  for (const blob of [toolCall.name, toolCall.title]) {
    const split = splitMcpName(blob);
    if (split) return split;
  }
  return undefined;
}

function stringField(meta: Record<string, unknown> | undefined, key: string) {
  const value = meta?.[key];
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/** The server name is everything before the second `__`. Tool names may contain hyphens. */
function splitMcpName(value: string | null | undefined) {
  if (!value) return undefined;
  const match = /mcp__([A-Za-z0-9][A-Za-z0-9_-]*)__([A-Za-z0-9][A-Za-z0-9_.:-]*)/.exec(value);
  if (!match) return undefined;
  return { server: match[1], tool: match[2] };
}

/** A write verb wins. A name that is neither is treated as a write, so it asks instead of passing. */
function mcpAccess(tool: string): "read" | "write" {
  if (MCP_WRITE.test(tool)) return "write";
  if (MCP_READ.test(tool)) return "read";
  return "write";
}

function classify(toolCall: ToolCallUpdate): Action {
  const mcp = mcpIdentity(toolCall);
  if (mcp) return { class: "mcp", server: mcp.server, tool: mcp.tool, access: mcpAccess(mcp.tool) };
  const kind = `${toolCall.kind ?? ""}`.toLowerCase();
  const name = `${toolCall.name ?? ""} ${toolCall.title ?? ""}`.trim();
  const paths = collectPaths(toolCall);
  const command = commandOf(toolCall);
  if (kind === "execute" || command) {
    return { class: "execute", command: command ?? name, paths: [...paths, ...pathsInText(command ?? "")] };
  }
  if (kind === "delete" || /^delete\b/i.test(name)) return { class: "delete", paths };
  if (kind === "fetch" || /^(webfetch|web_fetch|fetch)\b/i.test(name)) return { class: "fetch", paths };
  if (
    kind === "read" ||
    kind === "search" ||
    kind === "think" ||
    /^(read|grep|glob|search|list|ls)\b/i.test(name)
  ) {
    return { class: "read", paths };
  }
  if (kind === "edit" || /^(edit|write|notebook(?:edit)?)\b/i.test(name)) return { class: "edit", paths };
  if (kind === "move") return { class: "move", paths };
  if (kind === "switch_mode") return { class: "switch_mode", paths };
  return { class: "other", paths };
}

function commandOf(toolCall: ToolCallUpdate) {
  const input = record(toolCall.rawInput);
  if (!input) return undefined;
  for (const key of ["command", "cmd"]) {
    const value = input[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

function collectPaths(toolCall: ToolCallUpdate) {
  const paths: string[] = [];
  for (const location of toolCall.locations ?? []) {
    if (location?.path) paths.push(location.path);
  }
  const input = record(toolCall.rawInput);
  if (input) {
    for (const key of PATH_FIELDS) pushPath(paths, input[key]);
    const listed = input.paths;
    if (Array.isArray(listed)) for (const item of listed) pushPath(paths, item);
  }
  for (const found of pathsInText(toolCall.title ?? "")) paths.push(found);
  return paths;
}

function pushPath(paths: string[], value: unknown) {
  if (typeof value === "string" && value.trim()) paths.push(value.trim());
}

function pathsInText(text: string) {
  const found: string[] = [];
  for (const match of text.matchAll(/(?:^|[\s:'"(=])((?:\/|\.\.?\/|~\/|\.lilac\/)[^\s'")]+)/g)) {
    found.push(match[1].replace(/[.,;:]+$/, ""));
  }
  return found;
}

function record(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

function subjectKey(action: Action, root: string) {
  if (action.class === "mcp") return `mcp:${action.server}:${action.tool}`;
  if (action.class === "execute") return `execute:${(action.command ?? "").replace(/\s+/g, " ").trim()}`;
  if (action.class === "fetch") return "fetch";
  if (action.paths.length === 0) return action.class;
  const shown = action.paths.map((raw) => showPath(root, raw)).sort();
  return `${action.class}:${shown.join(",")}`;
}

function showPath(root: string, raw: string) {
  if (!pathInsideProject(root, raw)) return raw;
  const expanded = raw.startsWith("~") ? path.join(home(), raw.slice(1)) : raw;
  const relative = path.relative(canonicalRoot(root), canonicalize(path.resolve(root, expanded)));
  return relative === "" ? "." : relative;
}
