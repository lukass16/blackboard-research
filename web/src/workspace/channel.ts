import { queueText } from "@lilac/core/channel-format";
import { type ChannelThread, foldThreads } from "@lilac/core/channel-threads";
import type { ChannelEvent, ChannelMessage, Harness, RosterMember } from "@lilac/core/protocol";

export const USER = "user";
export const CHANNEL = "channel";

/** How the harness reads under a name. */
export const HARNESS_LABEL: Record<Harness, string> = {
  "claude-code": "Claude Code",
  codex: "Codex",
  opencode: "Blackboard",
};

/** Transcript plus the live queue pushed on `channel/event`. */
export type ChannelState = {
  messages: ChannelMessage[];
  /** Agent name → how many mentions are still waiting for them. */
  queue: Record<string, number>;
  /** Thread id (`""` for the main channel) → agents running a turn there now. Absent until the first `turn` event. */
  running?: Record<string, string[]>;
};

/**
 * One transcript row. Lines to or from the user are open chat.
 * Agent-to-agent lines (and coordinator status) fold into one conversation per user message.
 * A thread is one card where it opened. Its lines show only when the thread is open in the pane.
 */
export type ChannelRow =
  | { kind: "open"; message: ChannelMessage }
  | { kind: "conversation"; messages: ChannelMessage[] }
  | { kind: "thread"; thread: ChannelThread };

export const EMPTY_CHANNEL: ChannelState = { messages: [], queue: {} };

/**
 * The `@name` being typed, only when `@` starts the line.
 * A mention anywhere else is not routed, so the menu stays closed.
 */
/**
 * The member a draft addresses: `@Name` at the start of the first line.
 * A mention later in the draft is not who the next message goes to.
 */
export function addressedMember(text: string, members: readonly { name: string }[]): string | undefined {
  const line = text.split("\n", 1)[0] ?? "";
  const match = /^@(\S+)/.exec(line.trim());
  const name = match?.[1];
  if (!name) return undefined;
  return members.find((member) => member.name.toLowerCase() === name.toLowerCase())?.name;
}

/** Who a draft reaches. No `@` means the coordinator. `lead` is that member's channel role. */
export function draftTarget(
  text: string,
  members: readonly { name: string; coordinator: boolean }[],
): { name: string; lead: boolean } | undefined {
  if (members.length === 0) return;
  const named = addressedMember(text, members);
  const member =
    (named ? members.find((item) => item.name === named) : undefined) ??
    members.find((item) => item.coordinator) ??
    members[0];
  if (!member) return;
  return { name: member.name, lead: member.coordinator };
}

export function mentionQuery(text: string, caret: number): { start: number; query: string } | undefined {
  const end = Math.max(0, Math.min(caret, text.length));
  const before = text.slice(0, end);
  const lineStart = before.lastIndexOf("\n") + 1;
  const match = /^@([^\s@]*)$/.exec(before.slice(lineStart));
  if (!match) return;
  return { start: lineStart, query: match[1] ?? "" };
}

/** The `$code` being typed at the caret. Unlike `@`, a task reference may sit anywhere in a line. */
export function taskQuery(text: string, caret: number): { start: number; query: string } | undefined {
  const before = text.slice(0, Math.max(0, Math.min(caret, text.length)));
  const match = /(?:^|\s)\$([A-Za-z0-9-]*)$/.exec(before);
  if (!match) return;
  const query = match[1] ?? "";
  return { start: before.length - query.length - 1, query };
}

/**
 * The `#thread` being typed at the caret. Like `$`, it may sit anywhere in a line. `# ` (a Markdown heading) and a
 * `#` before a digit are not a thread, so the menu stays closed for them.
 */
export function threadQuery(text: string, caret: number): { start: number; query: string } | undefined {
  const before = text.slice(0, Math.max(0, Math.min(caret, text.length)));
  const match = /(?:^|\s)#([A-Za-z][A-Za-z0-9-]*)?$/.exec(before);
  if (!match) return;
  const query = match[1] ?? "";
  return { start: before.length - query.length - 1, query };
}

/** Fold one `channel/event` into the transcript. A repeated message id is ignored. */
export function applyChannelEvent(state: ChannelState, event: ChannelEvent): ChannelState {
  if (event.kind === "message") {
    if (state.messages.some((message) => message.id === event.message.id)) return state;
    return { ...state, messages: [...state.messages, event.message] };
  }
  if (event.kind === "queue") {
    const queue = { ...state.queue };
    if (event.waiting > 0) queue[event.agent] = event.waiting;
    else delete queue[event.agent];
    return { ...state, queue };
  }
  if (event.kind === "turn") {
    const key = event.thread ?? "";
    const others = (state.running?.[key] ?? []).filter((name) => name !== event.agent);
    const next = { ...state.running, [key]: event.working ? [...others, event.agent] : others };
    if (next[key]?.length === 0) delete next[key];
    return { ...state, running: next };
  }
  // The cap is a notice line in the transcript. The hop counter is not a second banner.
  return state;
}

/**
 * `to @Name` once the engine has taken the mention off the text, or every name when one line addressed
 * several. Absent when the line is for the user.
 */
export function addressLabel(message: ChannelMessage): string | undefined {
  if (message.to === USER || message.kind === "notice" || message.from === CHANNEL) return;
  const names = message.audience && message.audience.length > 1 ? message.audience : [message.to];
  return `to ${names.map((name) => `@${name}`).join(", ")}`;
}

/** Hover text listing who a send reaches. The chips and the `to @` label use these same names. */
export function recipientsLabel(names: readonly string[]): string {
  return `Recipients: ${names.map((name) => `@${name}`).join(", ")}`;
}

/**
 * Agents talking to agents fold into one conversation until the user speaks again; the user reads it on demand.
 * The user's lines and replies to the user stay open. `inThread` paints one thread's own lines flat,
 * as the channel would, without the open and close lines.
 */
export function channelRows(
  messages: ChannelMessage[],
  members: RosterMember[],
  inThread = false,
): ChannelRow[] {
  const isMember = (name: string) => members.some((member) => member.name === name);
  const rows: ChannelRow[] = [];
  // The engine delivers a line to several agents once per agent. The chat shows that ask once.
  const shown = messages.filter((message, index) => {
    const before = messages[index - 1];
    return !(
      message.audience &&
      message.audience.length > 1 &&
      before?.from === message.from &&
      before.text === message.text &&
      before.audience?.join() === message.audience.join() &&
      Math.abs(message.time - before.time) < 1000
    );
  });
  const threads = foldThreads(shown);
  // The one conversation open since the user last spoke. Later agent talk joins it, wherever it sits.
  let conversation: Extract<ChannelRow, { kind: "conversation" }> | undefined;
  for (const message of shown) {
    // The channel shows one card where a thread opened. Its lines are read in the thread.
    if (message.thread && !inThread) {
      const thread = threads.find((item) => item.id === message.thread);
      if (thread && message.kind === "thread" && message.threadStatus === "open")
        rows.push({ kind: "thread", thread });
      continue;
    }
    if (message.kind === "thread") continue;
    const agentTalk =
      message.kind === "status" ||
      (message.kind !== "notice" && isMember(message.from) && isMember(message.to));
    if (message.from === USER) conversation = undefined;
    if (!agentTalk) rows.push({ kind: "open", message });
    else if (conversation) conversation.messages.push(message);
    else {
      conversation = { kind: "conversation", messages: [message] };
      rows.push(conversation);
    }
  }
  return rows;
}

const noun = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** `Thread: unpushed branches review · Lead, Numerics · 7 messages`. The code card stays one line. */
export function threadLabel(thread: ChannelThread): string {
  return `Thread: ${thread.topic} · ${thread.participants.join(", ")} · ${noun(thread.messages, "message")}`;
}

/** `Agent conversation · 4 messages`. The colored dots beside it say who talked. */
export function conversationLabel(messages: ChannelMessage[]): string {
  return messages.length === 1
    ? "Agent conversation"
    : `Agent conversation · ${noun(messages.length, "message")}`;
}

/** History arrived after a few live messages: keep any line the history does not already have. */
export function mergeHistory(state: ChannelState, history: ChannelMessage[]): ChannelState {
  const seen = new Set(history.map((message) => message.id));
  const extra = state.messages.filter((message) => !seen.has(message.id));
  return { ...state, messages: [...history, ...extra] };
}

/** Same sentence `lilac chat` prints for a busy member. */
export function queueLabel(agent: string, waiting: number): string {
  return queueText(agent, waiting);
}
