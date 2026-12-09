import type { ChannelMessage, ThreadWorkflow } from "../protocol.js";
import { codeFromText } from "../tasks/code.js";
import { type LoopEnd, type SweepStage, workflowState } from "./workflow.js";

/**
 * A thread is a topic-scoped side conversation. Only its participants talk and see context in it.
 * The main channel gets one collapsed row, and the summary when the thread closes.
 *
 * A thread is not stored. It is a fold over the transcript: an open line, lines tagged with its
 * id, and a close line. Replay from `.lilac/channel.jsonl` therefore rebuilds every thread.
 */
export type ChannelThread = {
  /** Readable and unique, made from the topic (`damping`). An old log may hold the open line's number. */
  id: string;
  topic: string;
  /** `"user"` or the roster name that opened it. Only the opener closes it. */
  opener: string;
  /** Members who may speak and read here: the opener (when a member), everyone it named, and anyone invited later. */
  participants: string[];
  status: "open" | "closed";
  /** What the opener said when closing. This is the only part that reaches non-participants. */
  summary?: string;
  /** Lines inside, not counting the open and close lines or channel notices. */
  messages: number;
  /** The first line posted inside, shown as the starter's message on the channel card. */
  opening?: string;
  /** When the thread opened, for the collapsed row. */
  time: number;
  /** When its newest line was posted, to sort a list of threads. */
  last: number;
  /** How replies move here. Absent means free talk. */
  workflow?: ThreadWorkflow;
  /** The Task the thread works on. */
  task?: string;
  /** A workflow's round in progress (counted from the log, never stored), and why it ended once it has. */
  round?: number;
  ended?: LoopEnd;
  /** Why a workflow stopped taking turns at its Task's limit, until a person lets it continue. */
  paused?: string;
  /** A sweep's stage, and who it waits on now. */
  stage?: SweepStage;
  waiting?: string[];
};

/** Thread lines in a reply. Same strictness as `done-when:`: a line start, nothing inline. */
export type ThreadDirectives = {
  /** `thread: <topic>` opens a thread. The `@` lines that follow are its participants. */
  open?: string;
  /** `thread-done: <summary>` closes one. Every line after it is part of the summary. */
  close?: string;
  /** The text with the directive lines removed. */
  rest: string;
};

const OPEN = /^thread:[ \t]*(\S.*)$/i;
const CLOSE = /^thread-done:[ \t]*(.*)$/i;

export function parseThreadDirectives(text: string): ThreadDirectives {
  const lines = text.split(/\r\n|\n|\r/);
  const rest: string[] = [];
  let open: string | undefined;
  for (const [index, line] of lines.entries()) {
    const done = CLOSE.exec(line);
    // The summary runs to the end, so nothing after it is routed.
    if (done)
      return {
        open,
        close: [done[1] ?? "", ...lines.slice(index + 1)].join("\n").trim(),
        rest: rest.join("\n"),
      };
    const opened = open === undefined ? OPEN.exec(line) : null;
    if (opened) open = opened[1]?.trim();
    else rest.push(line);
  }
  return { open, rest: rest.join("\n") };
}

/** Every thread in the transcript, oldest first. */
export function foldThreads(messages: readonly ChannelMessage[]): ChannelThread[] {
  const threads = new Map<string, ChannelThread>();
  const loopLines = new Map<string, ChannelMessage[]>();
  for (const message of messages) {
    if (!message.thread) continue;
    if (message.kind === "thread" && message.threadStatus === "open") {
      threads.set(message.thread, {
        id: message.thread,
        topic: message.text,
        opener: message.from,
        participants: message.audience ?? [],
        status: "open",
        messages: 0,
        time: message.time,
        last: message.time,
        ...(message.workflow ? { workflow: message.workflow } : {}),
        ...(message.task ? { task: message.task } : {}),
      });
      continue;
    }
    const thread = threads.get(message.thread);
    if (!thread) continue;
    thread.last = message.time;
    if (message.invited)
      thread.participants.push(...message.invited.filter((name) => !thread.participants.includes(name)));
    if (message.removed)
      thread.participants = thread.participants.filter((name) => !message.removed?.includes(name));
    if (message.renamed) thread.topic = message.renamed;
    if (message.kind === "thread" && message.threadStatus === "closed") {
      thread.status = "closed";
      thread.summary = message.text;
    } else if (message.kind !== "notice") {
      thread.messages++;
      thread.opening ??= message.text;
    }
    if (message.hold === "paused") thread.paused = message.text;
    else if (message.hold === "continued") delete thread.paused;
    if (thread.workflow) loopLines.set(thread.id, [...(loopLines.get(thread.id) ?? []), message]);
  }
  for (const thread of threads.values()) {
    if (!thread.workflow) continue;
    const { round, ended, next, stage } = workflowState(
      thread.workflow,
      loopLines.get(thread.id) ?? [],
      thread.opener,
    );
    thread.round = round;
    if (ended) thread.ended = ended;
    if (stage) Object.assign(thread, { stage, waiting: next });
  }
  return [...threads.values()];
}

/** `#id` in running text. An id starts with a letter, so `#175` (a PR) never matches. */
const THREAD_REFERENCE = /(?<![\w#&])#([a-z][a-z0-9]*(?:-[a-z0-9]+)*)/gi;

/** The threads a text names with `#id`, each once. Only known ids count, so a color or a heading is left alone. */
export function referencedThreads(text: string, threads: readonly ChannelThread[]): ChannelThread[] {
  const named = new Set([...text.matchAll(THREAD_REFERENCE)].map((match) => match[1]?.toLowerCase()));
  return threads.filter((thread) => named.has(thread.id.toLowerCase()));
}

/** A readable id for a new thread: the topic's codeword, made unique among the ids already used. */
export function newThreadId(topic: string, threads: readonly ChannelThread[]): string {
  const used = new Set(threads.map((thread) => thread.id.toLowerCase()));
  return codeFromText(topic, "question", (code) => used.has(code));
}

/**
 * A thread as the rest of the channel sees it: id, topic, who, status, and size, never the lines.
 * `read_thread` returns the lines. This stub is the unit a later context policy can fold or expand.
 */
export function threadStub(thread: ChannelThread): string {
  const size = `${thread.messages} message${thread.messages === 1 ? "" : "s"}`;
  return `thread ${thread.id} "${thread.topic}" · ${thread.participants.join(", ")} · ${thread.status} · ${size}`;
}

/** A thread's stub, and its summary once closed. What a `#id` reference adds under a message. */
export function threadDetails(thread: ChannelThread): string {
  return `${threadStub(thread)}${thread.summary ? `. Summary: ${thread.summary}` : ""}`;
}

/** Tag a thread's open and close lines for the main channel's prompt, so each is a one-line stub. */
export function tagThreadLines(
  messages: ChannelMessage[],
  threads: readonly ChannelThread[],
): ChannelMessage[] {
  return messages.map((message) => {
    const thread = message.kind === "thread" ? threads.find((item) => item.id === message.thread) : undefined;
    if (!thread) return message;
    if (message.threadStatus === "closed")
      return { ...message, text: `(${threadStub(thread)}) ${message.text}` };
    return {
      ...message,
      text: `(${threadStub(thread)}) Opened. read_thread("${thread.id}") shows its lines.`,
    };
  });
}
