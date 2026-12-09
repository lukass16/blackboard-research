import type { TraceEvent } from "@lilac/core/protocol";

/**
 * One sidebar line and, in the transcript, either a collapsed row or a diff chip.
 * `text` is the sidebar sentence. `label` is the one-line row. `body` is what opens on click.
 * An edit also carries the file and the line counts the chip shows.
 */
export type Step = {
  key: string;
  kind: "tool" | "thought" | "edit" | "approval" | "cost";
  text: string;
  label: string;
  body: string;
  path?: string;
  added?: number;
  removed?: number;
};

/** Transcript order: assistant text and steps as they arrived, not reply-then-everything. */
export type Block = { kind: "text"; text: string } | { kind: "step"; key: string };

/** A prompt and the reply that followed it. Steps stay out of `reply` so the answer can stand alone. */
export type Turn = {
  seq: number;
  agent: string;
  prompt: string;
  /** Model and effort the harness reported for the turn. */
  model?: string;
  effort?: string;
  reply: string;
  steps: Step[];
  blocks: Block[];
  error?: string;
  pending: boolean;
  /** When the prompt was sent, in ms. `0` means the trace had no clock. */
  time: number;
  /** When the turn stopped or failed, in ms. Unset while it is still running. */
  endTime?: number;
  /** Saved transcript for this turn, when the setting is on. Absolute path. */
  transcript?: string;
};

type ToolUpdate = Extract<TraceEvent, { kind: "update" }>["update"] & {
  sessionUpdate: "tool_call" | "tool_call_update";
};

/** Trace events → chat turns. Message text is the reply; tools, edits, approvals, and cost are steps. */
export function turnsFrom(trace: TraceEvent[]): Turn[] {
  const turns: Turn[] = [];
  for (const event of trace) {
    if (event.kind === "prompt") {
      turns.push({
        seq: event.seq,
        agent: event.agent,
        prompt: event.text,
        reply: "",
        steps: [],
        blocks: [],
        pending: true,
        time: event.time,
      });
      continue;
    }
    const turn = turns.findLast((item) => item.agent === event.agent);
    if (!turn) continue;
    if (event.kind === "update") applyUpdate(turn, event.update);
    else if (event.kind === "decision") {
      const ask = trace.find((item) => item.kind === "permission" && item.id === event.id);
      const title = ask && ask.kind === "permission" ? ask.title : "this action";
      upsert(turn, `approval:${event.id}`, "approval", `${event.allow ? "Approved" : "Denied"}: ${title}`);
    } else if (event.kind === "model") {
      turn.model = event.model;
      turn.effort = event.effort;
    } else if (event.kind === "skills") {
      if (event.names.length > 0) upsert(turn, "skills", "tool", `Skills: ${event.names.join(", ")}`);
    } else if (event.kind === "stop") {
      turn.pending = false;
      turn.endTime = event.time;
    } else if (event.kind === "error") {
      turn.pending = false;
      turn.endTime = event.time;
      turn.error = event.message;
    } else if (event.kind === "transcript") {
      turn.transcript = event.file;
    }
  }
  return turns;
}

/** Permission prompts the turn is still waiting on. A decision takes the prompt out of this list. */
export function pendingApprovals(trace: TraceEvent[]) {
  return trace.filter(
    (event): event is Extract<TraceEvent, { kind: "permission" }> =>
      event.kind === "permission" &&
      !trace.some((other) => other.kind === "decision" && other.id === event.id),
  );
}

/** Project-pane line: the prompt while that agent's turn is open, otherwise idle. */
export function currentWork(agent: string, turns: Turn[]) {
  const turn = turns.findLast((item) => item.agent === agent);
  if (!turn?.pending) return { working: false, text: "Idle" };
  return { working: true, text: oneLine(turn.prompt, 72) || "Working" };
}

function applyUpdate(turn: Turn, update: Extract<TraceEvent, { kind: "update" }>["update"]) {
  if (update.sessionUpdate === "agent_thought_chunk") {
    if (update.content.type === "text" && update.content.text) appendThought(turn, update.content.text);
    return;
  }
  if (update.sessionUpdate === "agent_message_chunk") {
    if (update.content.type === "text") appendText(turn, update.content.text);
    return;
  }
  if (update.sessionUpdate === "usage_update") {
    if (update.cost)
      upsert(turn, "cost", "cost", `Cost ${update.cost.amount.toFixed(4)} ${update.cost.currency}`);
    return;
  }
  if (update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update")
    applyTool(turn, update);
}

function applyTool(turn: Turn, update: ToolUpdate) {
  const diffs = (update.content ?? []).flatMap((item) => (item.type === "diff" ? [item] : []));
  for (const diff of diffs) {
    const lines = diff.newText.trim().split("\n");
    const shown = lines.slice(0, 8).join("\n");
    const preview = lines.length > 8 ? `${shown}\n…` : shown;
    const { added, removed } = diffCounts(diff.oldText, diff.newText);
    upsert(turn, `edit:${diff.path}`, "edit", `Edit ${diff.path}\n${preview}`, {
      path: diff.path,
      added,
      removed,
    });
  }
  // A progress tick with no new title just repeats the tool line.
  if (
    update.sessionUpdate === "tool_call_update" &&
    update.status === "in_progress" &&
    !update.title &&
    !update.name
  ) {
    return;
  }
  const key = `tool:${update.toolCallId}`;
  const previous = turn.steps.find((step) => step.key === key);
  const title = update.title || update.name || update.kind || previous?.label || "tool";
  const detail = toolDetail(update.rawInput);
  const head = detail && !title.includes(detail) ? `${title}: ${detail}` : title;
  const status = update.status === "completed" || update.status === "failed" ? ` (${update.status})` : "";
  // A think-kind tool is a thought row. Later updates that omit kind keep that row.
  const kind = update.kind === "think" || previous?.kind === "thought" ? "thought" : "tool";
  const body = [head, update.status && update.status !== "in_progress" ? update.status : ""]
    .filter((part) => part.length > 0)
    .join("\n");
  upsert(turn, key, kind, `${head}${status}`, { label: oneLine(head, 96), body });
}

/** Lines added and removed between the two sides of a tool diff. Order changes do not count. */
export function diffCounts(oldText: string | null | undefined, newText: string) {
  const oldLines = splitLines(oldText ?? "");
  const newLines = splitLines(newText);
  const bag = new Map<string, number>();
  for (const line of oldLines) bag.set(line, (bag.get(line) ?? 0) + 1);
  let added = 0;
  for (const line of newLines) {
    const count = bag.get(line) ?? 0;
    if (count > 0) bag.set(line, count - 1);
    else added += 1;
  }
  let removed = 0;
  for (const count of bag.values()) removed += count;
  return { added, removed };
}

function splitLines(text: string) {
  if (!text) return [];
  const parts = text.split("\n");
  if (parts.at(-1) === "") parts.pop();
  return parts;
}

function appendText(turn: Turn, chunk: string) {
  turn.reply += chunk;
  const last = turn.blocks.at(-1);
  if (last?.kind === "text") last.text += chunk;
  else turn.blocks.push({ kind: "text", text: chunk });
}

function appendThought(turn: Turn, chunk: string) {
  const body = (turn.steps.find((step) => step.key === "thought")?.body ?? "") + chunk;
  const label = oneLine(body, 80);
  upsert(turn, "thought", "thought", label, { label, body });
}

function toolDetail(input: unknown) {
  if (!input || typeof input !== "object") return;
  const record = input as Record<string, unknown>;
  for (const key of ["command", "file_path", "filepath", "filePath", "path"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return oneLine(value, 120);
  }
}

function upsert(
  turn: Turn,
  key: string,
  kind: Step["kind"],
  text: string,
  extra: { label?: string; body?: string; path?: string; added?: number; removed?: number } = {},
) {
  const label = extra.label ?? oneLine(text, 96);
  const body = extra.body ?? "";
  const existing = turn.steps.find((step) => step.key === key);
  if (existing) {
    existing.kind = kind;
    existing.text = text;
    existing.label = label;
    existing.body = body;
    if (extra.path !== undefined) existing.path = extra.path;
    if (extra.added !== undefined) existing.added = extra.added;
    if (extra.removed !== undefined) existing.removed = extra.removed;
    return;
  }
  turn.steps.push({
    key,
    kind,
    text,
    label,
    body,
    path: extra.path,
    added: extra.added,
    removed: extra.removed,
  });
  turn.blocks.push({ kind: "step", key });
}

function oneLine(text: string, max: number) {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max)}…` : line;
}
