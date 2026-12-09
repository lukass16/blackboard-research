import type { SessionUpdate } from "@agentclientprotocol/sdk";
import type { AgentToolCall } from "../../protocol.js";

/**
 * Turns the ACP update stream of one agent turn into agent-run events: a subagent started, what each
 * agent is doing now, a subagent finished. The detector knows nothing about a vendor. A
 * `SubagentAdapter` says how one agent's adapter marks a subagent, so a new agent is one more adapter.
 */

export type ToolUpdate = Extract<SessionUpdate, { sessionUpdate: "tool_call" | "tool_call_update" }>;

/** What an adapter can tell about a subagent from one update. Fields arrive as the tool input streams in. */
export type SubagentInfo = { type?: string; description?: string; prompt?: string };

export interface SubagentAdapter {
  /** The subagent this tool call launches, or nothing when it is an ordinary tool. */
  launch(update: ToolUpdate): SubagentInfo | undefined;
  /** The id of the subagent that made this update. Nothing means the agent itself, or an adapter that does not say. */
  owner(update: SessionUpdate): string | undefined;
  /** The subagent's report out of the tool result text, when the adapter wraps it. */
  report?(text: string): string;
}

/** `id` is a tool call id. An event with no `id` is about the agent itself, the root of the turn. */
export type AgentRunEvent =
  // Sent again as more of a subagent's input arrives (its type, then its prompt). Later fields fill in.
  | { kind: "started"; id: string; parent?: string; type?: string; description?: string; prompt?: string }
  | { kind: "activity"; id?: string; text?: string; tool?: AgentToolCall }
  | { kind: "finished"; id: string; status: "done" | "failed"; result: string };

// How much of the latest message counts as "what it is doing".
const MESSAGE_TAIL_CHARS = 200;

/** One line, at most `max` characters, with an ellipsis when cut. */
export function clip(text: string, max: number) {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/** The text of a tool result: its content blocks, or the raw output when the adapter sent only that. */
export function resultText(update: ToolUpdate): string {
  const blocks = (update.content ?? []).flatMap((item) =>
    item.type === "content" && item.content.type === "text" ? [item.content.text] : [],
  );
  if (blocks.length > 0) return blocks.join("\n");
  const raw = update.rawOutput as { output?: unknown } | string | undefined;
  if (typeof raw === "string") return raw;
  return typeof raw?.output === "string" ? raw.output : "";
}

/** One detector per agent turn: it remembers which tool calls are subagents and who made each call. */
export class SubagentDetector {
  // Subagent tool call id → the adapter that recognized it.
  private readonly launched = new Map<string, SubagentAdapter>();
  // Ordinary tool call id → its owner and last known fields, since an update may carry only a status.
  private readonly owners = new Map<string, string | undefined>();
  private readonly tools = new Map<string, AgentToolCall>();
  // The tool call each owner started last, which is what it is "doing now".
  private readonly current = new Map<string | undefined, string>();
  private readonly message = new Map<string | undefined, string>();

  constructor(private readonly adapters: SubagentAdapter[]) {}

  detect(update: SessionUpdate): AgentRunEvent[] {
    if (update.sessionUpdate === "agent_message_chunk" && update.content.type === "text") {
      const owner = this.ownerOf(update);
      const tail = ((this.message.get(owner) ?? "") + update.content.text).slice(-MESSAGE_TAIL_CHARS);
      this.message.set(owner, tail);
      return [{ kind: "activity", id: owner, text: clip(tail, MESSAGE_TAIL_CHARS) }];
    }
    if (update.sessionUpdate !== "tool_call" && update.sessionUpdate !== "tool_call_update") return [];

    const id = update.toolCallId;
    const owner = this.ownerOf(update) ?? this.owners.get(id);
    const found = this.adapters.flatMap((adapter) => {
      const info = adapter.launch(update);
      return info ? [{ adapter, info }] : [];
    })[0];
    const adapter = this.launched.get(id) ?? found?.adapter;

    if (adapter) {
      const events: AgentRunEvent[] = [];
      const info = found?.info ?? {};
      if (!this.launched.has(id) || info.type || info.description || info.prompt) {
        this.launched.set(id, adapter);
        events.push({ kind: "started", id, parent: owner, ...info });
      }
      if (update.status === "completed" || update.status === "failed") {
        const text = resultText(update);
        events.push({
          kind: "finished",
          id,
          status: update.status === "completed" ? "done" : "failed",
          result: adapter.report?.(text) ?? text,
        });
      }
      return events;
    }

    // An ordinary tool call: it is the owner's current activity while it is the latest one.
    this.owners.set(id, owner);
    const before = this.tools.get(id);
    const tool: AgentToolCall = {
      id,
      title: update.title ?? before?.title ?? "tool",
      status: update.status ?? before?.status ?? "pending",
      ...((update.kind ?? before?.kind) ? { kind: update.kind ?? before?.kind } : {}),
    };
    this.tools.set(id, tool);
    if (update.sessionUpdate === "tool_call") {
      this.current.set(owner, id);
      this.message.delete(owner);
    }
    const showsTitle =
      this.current.get(owner) === id && (update.sessionUpdate === "tool_call" || update.title);
    return [{ kind: "activity", id: owner, text: showsTitle ? tool.title : undefined, tool }];
  }

  private ownerOf(update: SessionUpdate) {
    return this.adapters.map((adapter) => adapter.owner(update)).find(Boolean);
  }
}
