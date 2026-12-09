import type { SessionUpdate, ToolCallStatus } from "@agentclientprotocol/sdk";
import type {
  ActivityPhase,
  ActivitySpawn,
  ActivityTool,
  AgentActivity,
  AgentUsage,
  TraceEvent,
} from "../protocol.js";
import type { Trace } from "../trace.js";
import { claudeCode } from "./tree/claude.js";
import { codex } from "./tree/codex.js";
import { type AgentRunEvent, SubagentDetector } from "./tree/detector.js";
import { openCode } from "./tree/opencode.js";

/**
 * Live "what this agent is doing" for the channel, the sidebar, the graph, and `lilac chat`.
 * It is a fold of the trace (ACP updates, permission prompts, and `@` delegations the channel records).
 * Idle agents are left out. Nothing here polls the agent.
 */

const TASK_CHARS = 160;
const TOOL_CHARS = 72;
const MAX_TOOLS = 6;
const MAX_FILES = 12;
const MAX_SPAWNS = 8;
const FILE_KEYS = ["file_path", "filepath", "filePath", "path", "file"] as const;

// ACP tool kind → the Claude Code line. `execute` keeps the command. The others name the file.
const TOOL_LINE: Record<string, (target?: string) => string> = {
  read: (target) => (target ? `Reading ${fileName(target)}…` : "Reading…"),
  edit: (target) => (target ? `Editing ${fileName(target)}…` : "Editing…"),
  delete: (target) => (target ? `Deleting ${fileName(target)}…` : "Deleting…"),
  move: (target) => (target ? `Moving ${fileName(target)}…` : "Moving…"),
  search: (target) => (target ? `Searching ${clip(target, 48)}…` : "Searching…"),
  execute: (target) => (target ? `Running: ${clip(target, TOOL_CHARS)}` : "Running…"),
  fetch: (target) => (target ? `Fetching ${clip(target, 48)}…` : "Fetching…"),
  switch_mode: () => "Switching mode…",
};

// Adapters often send a tool name and no kind. The kind is what picks the verb.
const KIND_BY_NAME: Record<string, string> = {
  read: "read",
  bash: "execute",
  shell: "execute",
  execute: "execute",
  edit: "edit",
  write: "edit",
  multiedit: "edit",
  delete: "delete",
  grep: "search",
  glob: "search",
  search: "search",
  webfetch: "fetch",
  fetch: "fetch",
  think: "think",
};

type ToolUpdate = Extract<SessionUpdate, { sessionUpdate: "tool_call" | "tool_call_update" }>;

/** Open turn. `work` is the tool or thought. The visible `phase` may be an approval or a wait on top of it. */
type OpenTurn = {
  agent: string;
  startedAt: number;
  task: string;
  work: ActivityPhase;
  workToolId?: string;
  phase: ActivityPhase;
  phaseAt: number;
  /** A dream turn. The line stays "Dreaming…" for the whole turn. */
  dream: boolean;
  usage?: AgentUsage;
  tools: ActivityTool[];
  files: string[];
  subagents: ActivitySpawn[];
  pending: Map<string, string>;
  delegates: string[];
  detector: SubagentDetector;
};

/** One line for a working agent: the verb, how long this phase has run, then cost and context tokens. */
export function activityLine(activity: AgentActivity, now: number): string {
  const parts = [phaseText(activity.phase), formatElapsed(now - activity.phaseAt)];
  if (activity.usage?.cost) parts.push(formatCost(activity.usage.cost));
  if (activity.usage) parts.push(`${formatTokens(activity.usage.tokens)} tok`);
  return parts.join("  ·  ");
}

/** The CLI status line. Empty when nobody is working, so an idle chat prints nothing. */
export function activityStatusText(activities: AgentActivity[], now: number): string {
  if (activities.length === 0) return "";
  return activities.map((activity) => `${activity.agent}  ${activityLine(activity, now)}`).join("   ");
}

/** Replay the trace into the working set. Same events always produce the same snapshot. */
export function foldActivity(events: TraceEvent[]): AgentActivity[] {
  const turns = new Map<string, OpenTurn>();
  for (const event of events) {
    apply(turns, event);
    const open = new Set(turns.keys());
    for (const turn of turns.values()) syncPhase(turn, open, event.time);
  }
  return [...turns.values()]
    .map(snapshot)
    .sort((a, b) => a.startedAt - b.startedAt || a.agent.localeCompare(b.agent));
}

/** Hold the fold and publish it when a trace event changes who is working or what they are doing. */
export function watchActivity(trace: Trace, onChange: (activities: AgentActivity[]) => void) {
  let last = "";
  const publish = () => {
    const activities = foldActivity(trace.events);
    const next = JSON.stringify(activities);
    if (next === last) return;
    last = next;
    onChange(activities);
  };
  trace.subscribe(() => publish());
  return { list: () => foldActivity(trace.events) };
}

function apply(turns: Map<string, OpenTurn>, event: TraceEvent) {
  if (event.kind === "prompt") {
    turns.set(event.agent, openTurn(event.agent, event.text, event.time));
    return;
  }
  if (event.kind === "stop" || event.kind === "error") {
    turns.delete(event.agent);
    return;
  }
  const turn = turns.get(event.agent);
  if (!turn) return;
  if (event.kind === "permission") turn.pending.set(event.id, event.title);
  else if (event.kind === "decision") turn.pending.delete(event.id);
  else if (event.kind === "delegate") {
    if (!turn.delegates.includes(event.to)) turn.delegates.push(event.to);
  } else if (event.kind === "update") applyUpdate(turn, event.update);
}

function openTurn(agent: string, task: string, time: number): OpenTurn {
  // Dream prompts are recorded as "Dream: …". The sidebar says Dreaming, not Responding.
  const dream = task.startsWith("Dream:");
  const phase: ActivityPhase = dream ? { kind: "dreaming" } : { kind: "thinking" };
  return {
    agent,
    startedAt: time,
    task: clip(task, TASK_CHARS) || "Working",
    work: phase,
    phase,
    phaseAt: time,
    dream,
    tools: [],
    files: [],
    subagents: [],
    pending: new Map(),
    delegates: [],
    detector: new SubagentDetector([claudeCode, codex, openCode]),
  };
}

function applyUpdate(turn: OpenTurn, update: SessionUpdate) {
  if (update.sessionUpdate === "usage_update") {
    turn.usage = {
      tokens: update.used,
      ...(update.size > 0 ? { size: update.size } : {}),
      ...(update.cost ? { cost: { amount: update.cost.amount, currency: update.cost.currency } } : {}),
    };
    return;
  }
  if (update.sessionUpdate === "agent_thought_chunk") {
    if (update.content.type === "text" && update.content.text) turn.work = { kind: "thinking" };
    return;
  }
  const events = turn.detector.detect(update);
  for (const event of events) noteSpawn(turn, event);
  if (update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update") {
    const parent = events.some((event) => event.kind === "activity" && !event.id && event.tool);
    if (parent) noteTool(turn, update);
    return;
  }
  // A reply chunk with no tool in flight is the agent writing, not still on the last tool.
  const speaking = events.some((event) => event.kind === "activity" && !event.id && !event.tool);
  if (speaking && !turn.tools.some((tool) => tool.status === "pending" || tool.status === "in_progress"))
    turn.work = { kind: "responding" };
}

function noteSpawn(turn: OpenTurn, event: AgentRunEvent) {
  if (event.kind === "started") {
    const known = turn.subagents.find((spawn) => spawn.id === event.id);
    const spawn = known ?? {
      id: event.id,
      type: "subagent",
      description: "",
      status: "running" as const,
    };
    if (event.type) spawn.type = event.type;
    if (event.description) spawn.description = clip(event.description, TASK_CHARS);
    if (!known) turn.subagents = [...turn.subagents, spawn].slice(-MAX_SPAWNS);
    return;
  }
  if (event.kind === "finished") {
    const spawn = turn.subagents.find((item) => item.id === event.id);
    if (spawn) spawn.status = event.status;
    return;
  }
  if (event.id && event.text) {
    const spawn = turn.subagents.find((item) => item.id === event.id);
    if (spawn) spawn.activity = clip(event.text, TASK_CHARS);
  }
}

function noteTool(turn: OpenTurn, update: ToolUpdate) {
  const previous = turn.tools.find((tool) => tool.id === update.toolCallId);
  const status: ToolCallStatus = update.status ?? previous?.status ?? "pending";
  const unchanged =
    !update.title && !update.kind && !update.name && update.rawInput == null && !update.locations;
  const label = unchanged && previous ? previous.label : toolLabel(update, previous);
  const tool: ActivityTool = { id: update.toolCallId, label, status };
  if (previous) {
    previous.label = label;
    previous.status = status;
  } else turn.tools = [...turn.tools, tool].slice(-MAX_TOOLS);
  for (const file of touchedPaths(update)) {
    if (!turn.files.includes(file)) turn.files = [...turn.files, file].slice(-MAX_FILES);
  }
  if (status === "pending" || status === "in_progress") {
    turn.work = workPhase(update, label);
    turn.workToolId = update.toolCallId;
  } else if (turn.workToolId === update.toolCallId) {
    turn.work = { kind: "thinking" };
    turn.workToolId = undefined;
  }
}

/** A think-kind tool is "Thinking…", not a second label. Everything else keeps the verb line. */
function workPhase(update: ToolUpdate, label: string): ActivityPhase {
  const kind =
    update.kind && update.kind !== "other"
      ? update.kind
      : (kindFromName(update.name) ?? kindFromName(update.title));
  if (kind === "think") return { kind: "thinking" };
  return { kind: "tool", label };
}

function toolLabel(update: ToolUpdate, previous: ActivityTool | undefined) {
  const kind =
    update.kind && update.kind !== "other"
      ? update.kind
      : (kindFromName(update.name) ?? kindFromName(update.title));
  if (kind === "think") return "Thinking…";
  const target = targetOf(kind, update);
  const line = kind ? TOOL_LINE[kind] : undefined;
  if (line) return line(target);
  const title = update.title || update.name || previous?.label || "Working";
  return withEllipsis(title);
}

function kindFromName(name: string | null | undefined) {
  if (!name) return;
  return KIND_BY_NAME[name.toLowerCase().replace(/[^a-z]/g, "")];
}

function targetOf(kind: string | undefined, update: ToolUpdate) {
  const input = fields(update.rawInput);
  const read = (key: string) => {
    const value = input?.[key];
    return typeof value === "string" && value.trim() ? value.trim() : undefined;
  };
  if (kind === "execute") return read("command") ?? read("cmd");
  return (
    read("file_path") ??
    read("filepath") ??
    read("filePath") ??
    read("path") ??
    update.locations?.find((location) => location.path)?.path ??
    read("url") ??
    read("query") ??
    read("pattern")
  );
}

function touchedPaths(update: ToolUpdate) {
  const paths: string[] = [];
  for (const location of update.locations ?? []) if (location.path) paths.push(location.path);
  for (const item of update.content ?? []) if (item.type === "diff" && item.path) paths.push(item.path);
  if (update.kind === "execute") return paths;
  const input = fields(update.rawInput);
  if (!input) return paths;
  for (const key of FILE_KEYS) {
    const value = input[key];
    if (typeof value === "string" && value.trim()) paths.push(value.trim());
  }
  return paths;
}

function fields(input: unknown): Record<string, unknown> | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input)) return;
  return Object.fromEntries(Object.entries(input));
}

/** Approval beats a wait, a wait beats the tool. A running helper shows only when the parent is not in its own tool. */
function visiblePhase(turn: OpenTurn, open: Set<string>): ActivityPhase {
  if (turn.dream) return { kind: "dreaming" };
  const pending = [...turn.pending.values()];
  if (pending.length > 0) return { kind: "approval", title: pending[0] ?? "" };
  const waiting = turn.delegates.filter((name) => open.has(name));
  const [first, ...rest] = waiting;
  if (first) return { kind: "delegated", agents: [first, ...rest] };
  const running = turn.subagents.filter((spawn) => spawn.status === "running");
  if (turn.work.kind !== "tool" && running.length > 0) {
    const child = running[running.length - 1];
    return { kind: "subagent", label: child?.type || "subagent" };
  }
  return turn.work;
}

function syncPhase(turn: OpenTurn, open: Set<string>, time: number) {
  const phase = visiblePhase(turn, open);
  if (phaseKey(phase) === phaseKey(turn.phase)) return;
  turn.phase = phase;
  turn.phaseAt = time;
}

function snapshot(turn: OpenTurn): AgentActivity {
  return {
    agent: turn.agent,
    startedAt: turn.startedAt,
    phaseAt: turn.phaseAt,
    task: turn.task,
    phase: turn.phase,
    ...(turn.usage ? { usage: turn.usage } : {}),
    tools: turn.tools.map((tool) => ({ ...tool })),
    files: [...turn.files],
    subagents: turn.subagents.map((spawn) => ({ ...spawn })),
  };
}

function phaseText(phase: ActivityPhase): string {
  switch (phase.kind) {
    case "thinking":
      return "Thinking…";
    case "responding":
      return "Responding…";
    case "dreaming":
      return "Dreaming…";
    case "tool":
      return phase.label;
    case "approval":
      return phase.title ? `Waiting for approval: ${phase.title}` : "Waiting for approval";
    case "delegated":
      return phase.agents.length === 1
        ? `Waiting on @${phase.agents[0]}`
        : `Waiting on @${phase.agents.join(", @")}`;
    case "subagent":
      return `Waiting on ${phase.label}`;
    default: {
      const neverPhase: never = phase;
      return neverPhase;
    }
  }
}

function phaseKey(phase: ActivityPhase): string {
  switch (phase.kind) {
    case "thinking":
    case "responding":
    case "dreaming":
      return phase.kind;
    case "tool":
      return `tool:${phase.label}`;
    case "approval":
      return `approval:${phase.title}`;
    case "delegated":
      return `delegated:${phase.agents.join("\0")}`;
    case "subagent":
      return `subagent:${phase.label}`;
    default: {
      const neverPhase: never = phase;
      return neverPhase;
    }
  }
}

function formatElapsed(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

function formatCost(cost: { amount: number; currency: string }) {
  const amount = cost.amount < 1 ? cost.amount.toFixed(4) : cost.amount.toFixed(2);
  return cost.currency === "USD" ? `$${amount}` : `${amount} ${cost.currency}`;
}

/** How full the model's window is, for the detail panel. Absent when the adapter reports no window size. */
export function contextFill({ tokens, size }: AgentUsage): { percent: number; size: string } | undefined {
  if (!size) return;
  return { percent: Math.round((tokens / size) * 100), size: formatTokens(size) };
}

function formatTokens(tokens: number) {
  return tokens.toLocaleString("en-US");
}

function fileName(path: string) {
  const name = path.split(/[/\\]/).findLast(Boolean);
  return name ? clip(name, 48) : clip(path, 48);
}

function withEllipsis(text: string) {
  const line = clip(text, TOOL_CHARS);
  if (!line) return "Working…";
  if (line.endsWith("…")) return line;
  if (line.endsWith("...")) return `${line.slice(0, -3)}…`;
  return `${line}…`;
}

function clip(text: string, max: number) {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}
