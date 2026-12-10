import type { ChannelThread } from "@lilac/core/channel-threads";
import type { ChannelAttachment, ChannelMessage, RosterMember } from "@lilac/core/protocol";
import type { ReactNode } from "react";
import { themeColor } from "../theme-color";
import { formatDuration } from "./agent-tree";
import {
  addressLabel,
  CHANNEL,
  type ChannelRow,
  channelRows,
  conversationLabel,
  queueLabel,
  recipientsLabel,
  threadLabel,
  USER,
} from "./channel";
import { messageClock, middleEllipsis } from "./chat";
import type { Step, Turn } from "./turns";

/**
 * One transcript, two painters. Terminal and bubbles both read this list.
 * A step is a tool line or an edit. Open or closed lives in the view, not here.
 */
export type TranscriptStep =
  | { kind: "edit"; key: string; path: string; added: number; removed: number; failed?: boolean }
  | { kind: "line"; key: string; label: string; body: string; failed?: boolean };

type TranscriptQueue = {
  kind: "queue";
  key: string;
  text: string;
  participants: Array<{ name: string; color: string }>;
};
type TranscriptWorking = { kind: "working"; key: string; name: string; color: string; line: string };

export type TranscriptItem =
  | { kind: "notice"; key: string; text: string; align: boolean }
  | {
      kind: "user";
      key: string;
      text: string;
      /** Files sent with the line, shown as chips above its text. */
      files?: Array<{ name: string; role: ChannelAttachment["role"]; bytes: number }>;
      label?: string;
      /** Who received this line. Same names as the chip. */
      tip?: string;
      toColor?: string;
      /** Each addressee with its own roster color, for the `to @A, @B` chip. */
      recipients?: Array<{ name: string; color?: string }>;
      clock?: string;
      iso?: string;
    }
  | {
      kind: "agent";
      key: string;
      name: string;
      lead: boolean;
      /** Quiet `GPT-5.5 high` beside the name: what this turn ran with. */
      engine?: string;
      color: string;
      text: string;
      label?: string;
      tip?: string;
      toColor?: string;
      recipients?: Array<{ name: string; color?: string }>;
      clock?: string;
      iso?: string;
      doneWhen?: string;
      /** The agent proposal this line carries. Its confirm card paints under the text. */
      proposal?: string;
      /** The graph this line shows: its card paints under the text. */
      graph?: { name: string; rows: string[] };
      /** The paper artefact this line read: its claim graph paints under the text. */
      paper?: string;
      /** The widget this line shows. Only the newest line of a widget paints its live card; older ones link to it. */
      widget?: { id: string; live: boolean };
      /** How long the turn ran, like `15s`. Unset while it runs or when the trace has no clock. */
      worked?: string;
      /** Saved transcript for this turn. The Worked row copies its path. */
      transcript?: string;
      steps: TranscriptStep[];
    }
  | {
      /** Agents talking to agents, collapsed to one row the user can open. Open or closed lives in the view. */
      kind: "conversation";
      key: string;
      label: string;
      /** Who talked, as dots in their roster colors beside the label. */
      participants: Array<{ name: string; color: string }>;
      messages: Array<{
        id: string;
        from: string;
        /** Unset for a coordinator status line, which is to the user. */
        to?: string;
        toColor?: string;
        color: string;
        text: string;
        doneWhen?: string;
      }>;
    }
  | {
      /** A topic-scoped side conversation, as one card. Opening it shows its lines in the pane. */
      kind: "thread";
      key: string;
      id: string;
      label: string;
      topic: string;
      /** The first line posted inside, as a muted preview on the card. */
      opening?: string;
      /** Participant dots, each in its roster color. */
      participants: Array<{ name: string; color: string }>;
      replies: number;
      /** Relative time of the last line, when the messages have a real clock. */
      clock?: string;
      status: "open" | "closed";
      /** What the opener posted back when it closed. Shown under the card. */
      summary?: string;
    }
  | TranscriptQueue
  | TranscriptWorking
  | {
      /** Queues and live work folded into one quiet row. Opening it shows each line. */
      kind: "activity";
      key: string;
      label: string;
      participants: Array<{ name: string; color: string }>;
      parts: Array<TranscriptQueue | TranscriptWorking>;
    }
  | {
      kind: "approval";
      key: string;
      id: string;
      agent: string;
      /** Full ask, for the tooltip. */
      title: string;
      /** Ellipsized ask, for the row. */
      shown: string;
      pathLike: boolean;
      color: string;
    };

/** What a painter needs besides the items. Prose, tools, and approvals stay one implementation. */
export type TranscriptPaint = {
  prose: (text: string) => ReactNode;
  openSteps: Readonly<Record<string, boolean>>;
  onToggle: (messageId: string, stepKey: string) => void;
  /** Chat cards: per-message tool/action list expanded. Unset uses `showActionsDefault`. */
  expandedActions: Readonly<Record<string, boolean>>;
  showActionsDefault: boolean;
  onToggleActions: (messageId: string) => void;
  onOpenDiff: (path: string) => void;
  onOpenActivity: (name: string) => void;
  onRespond: (id: string, choice: { allow: boolean; always?: boolean }) => void;
  /** Open a thread in the pane, in place of the channel. */
  onOpenThread: (thread: string) => void;
};

/** Roster ink for a card or a name. A missing member uses the quiet color. */
function agentInk(members: readonly RosterMember[], name: string | undefined): string {
  return themeColor(members.find((member) => member.name === name)?.color ?? "var(--muted)");
}

/** Addressee chip. No token when that member has no roster color. */
function chipInk(members: readonly RosterMember[], name: string): string | undefined {
  const color = members.find((member) => member.name === name)?.color;
  if (!color) return;
  return themeColor(color);
}

function clockOf(time: number): { clock?: string; iso?: string } {
  const clock = messageClock(time);
  if (!clock) return {};
  return { clock, iso: new Date(time).toISOString() };
}

/**
 * The turn that wrote this agent's latest line. A turn that started after the line is the next reply's,
 * still in progress, so its actions must not pile onto the old bubble. Without a clock, take the latest.
 */
function latestTurn(message: ChannelMessage, messages: ChannelMessage[], turns: Turn[]): Turn | undefined {
  if (message.from === USER || message.from === CHANNEL || message.kind === "notice") return;
  const last = messages.findLast((item) => item.from === message.from);
  if (last?.id !== message.id) return;
  return turns.findLast(
    (item) =>
      item.agent === message.from && (message.time <= 0 || item.time <= 0 || item.time <= message.time),
  );
}

/** `GPT-5.5 high`: the model id with GPT upper-cased, then the effort. Unset when the turn recorded neither. */
function engineLabel(turn: Turn | undefined): string | undefined {
  const model = turn?.model?.replace(/^gpt-/i, "GPT-");
  return [model, turn?.effort].filter(Boolean).join(" ") || undefined;
}

/** Time the turn took, once it has stopped and the trace carries a clock. */
function workedFor(turn: Turn | undefined): string | undefined {
  if (!turn?.endTime || turn.time <= 0 || turn.endTime - turn.time < 1000) return;
  return formatDuration(turn.endTime - turn.time);
}

function stepFailed(step: Step): boolean {
  return step.label.includes("(failed)") || step.text.includes("(failed)");
}

/** The edit line already names the path. Drop the twin tool row for that same file. */
function presentSteps(steps: Step[]): TranscriptStep[] {
  return steps
    .filter(
      (step, _, all) =>
        step.kind !== "tool" ||
        !all.some((other) => other.kind === "edit" && other.path && step.label.includes(other.path)),
    )
    .map((step) => {
      const failed = stepFailed(step);
      return step.kind === "edit" && step.path
        ? {
            kind: "edit",
            key: step.key,
            path: step.path,
            added: step.added ?? 0,
            removed: step.removed ?? 0,
            failed,
          }
        : { kind: "line", key: step.key, label: step.label, body: step.body, failed };
    });
}

/**
 * Channel events in paint order. Both styles render this list.
 * Queue, live work, notices, and approvals follow the messages, on the main column.
 */
export function buildTranscript(input: {
  messages: ChannelMessage[];
  /** The thread open in the pane. Its lines paint flat, like a channel. Without it, the main channel. */
  thread?: ChannelThread;
  members: RosterMember[];
  turns: Turn[];
  queue: Record<string, number>;
  working: Array<{ name: string; color: string; line: string }>;
  notices: string[];
  waiting: Array<{ id: string; agent: string; title: string }>;
}): TranscriptItem[] {
  const { thread, members, turns } = input;
  // Live work and the queue belong to an open thread's participants. A closed thread has none.
  const here = (name: string) => !thread || (thread.status === "open" && thread.participants.includes(name));
  const messages = thread ? input.messages.filter((message) => message.thread === thread.id) : input.messages;
  // Each widget has one live card in this pane: its newest line.
  const newestCard = new Map(
    messages.flatMap((message) => (message.widget ? [[message.widget.id, message.id]] : [])),
  );
  const paintRows = (rows: ChannelRow[]): TranscriptItem[] =>
    rows.flatMap((row): TranscriptItem[] => {
      if (row.kind === "conversation")
        return [
          {
            kind: "conversation",
            key: row.messages.map((message) => message.id).join("-"),
            label: conversationLabel(row.messages),
            participants: [...new Set(row.messages.flatMap((message) => [message.from, message.to]))]
              .filter((name) => name !== USER)
              .map((name) => ({ name, color: agentInk(members, name) })),
            messages: row.messages.map((message) => ({
              id: message.id,
              from: message.from,
              to: message.to === USER ? undefined : message.to,
              toColor: chipInk(members, message.to),
              color: agentInk(members, message.from),
              text: message.text,
              doneWhen: message.doneWhen,
            })),
          },
        ];
      if (row.kind === "thread")
        return [
          {
            kind: "thread",
            key: `thread-${row.thread.id}`,
            id: row.thread.id,
            label: threadLabel(row.thread),
            topic: row.thread.topic,
            opening: row.thread.opening,
            participants: row.thread.participants.map((name) => ({ name, color: agentInk(members, name) })),
            replies: row.thread.messages,
            clock: messageClock(row.thread.last),
            status: row.thread.status,
            summary: row.thread.summary,
          },
        ];
      return [paintMessage(row.message)];
    });
  // With one agent, every line goes to it: no address and no lead badge to tell it apart.
  const solo = members.length === 1;
  const paintMessage = (message: ChannelMessage): TranscriptItem => {
    if (message.kind === "notice" || message.from === CHANNEL)
      return { kind: "notice", key: message.id, text: message.text, align: false };
    const label = solo ? undefined : addressLabel(message);
    const toColor = label ? chipInk(members, message.to) : undefined;
    const recipients = message.audience && message.audience.length > 1 ? message.audience : [message.to];
    const tip = label ? recipientsLabel(recipients) : undefined;
    const colored = label ? recipients.map((name) => ({ name, color: chipInk(members, name) })) : undefined;
    const clock = clockOf(message.time);
    if (message.from === USER)
      return {
        kind: "user",
        key: message.id,
        text: message.text,
        ...(message.attachments?.length
          ? {
              files: message.attachments
                .filter((file) => file.role !== "paste")
                .map((file) => ({ name: file.name, role: file.role, bytes: file.bytes })),
            }
          : {}),
        label,
        tip,
        toColor,
        recipients: colored,
        ...clock,
      };
    const member = members.find((item) => item.name === message.from);
    const turn = latestTurn(message, messages, turns);
    return {
      kind: "agent",
      key: message.id,
      name: member?.name ?? message.from,
      lead: !solo && member?.coordinator === true,
      engine: engineLabel(
        turns.findLast(
          (item) =>
            item.agent === message.from && (message.time <= 0 || item.time <= 0 || item.time <= message.time),
        ),
      ),
      color: agentInk(members, message.from),
      text: message.text,
      label,
      tip,
      toColor,
      recipients: colored,
      ...clock,
      doneWhen: message.doneWhen,
      proposal: message.proposal,
      graph: message.graph,
      paper: message.paper,
      widget: message.widget && {
        id: message.widget.id,
        live: newestCard.get(message.widget.id) === message.id,
      },
      worked: workedFor(turn),
      transcript: turn?.transcript,
      steps: presentSteps(
        turn?.steps.filter(
          (step) => step.kind === "tool" || step.kind === "thought" || step.kind === "edit",
        ) ?? [],
      ),
    };
  };
  const items = paintRows(channelRows(messages, members, thread !== undefined));
  if (thread?.status === "closed")
    items.push({
      key: "thread-closed",
      kind: "notice",
      text: thread.summary ? `Thread closed: ${thread.summary}` : "Thread closed",
      align: false,
    });
  // Queued and working agents share one collapsed row, so activity stays easy to miss.
  const parts: Array<TranscriptQueue | TranscriptWorking> = [];
  for (const [agent, count] of Object.entries(input.queue)) {
    if (count > 0 && here(agent))
      parts.push({
        kind: "queue",
        key: `queue-${agent}`,
        text: queueLabel(agent, count),
        participants: [{ name: agent, color: agentInk(members, agent) }],
      });
  }
  for (const activity of input.working) {
    if (!here(activity.name)) continue;
    parts.push({
      kind: "working",
      key: `working-${activity.name}`,
      name: activity.name,
      color: themeColor(activity.color),
      line: activity.line,
    });
  }
  // A turn the user asked for stays a plain line. Only agent-to-agent work folds.
  const userAsked = (part: TranscriptQueue | TranscriptWorking) => {
    const name = part.kind === "queue" ? part.participants[0]?.name : part.name;
    return messages.findLast((message) => message.to === name)?.from === USER;
  };
  items.push(...parts.filter(userAsked));
  const folded = parts.filter((part) => !userAsked(part));
  if (folded.length > 0) {
    const named = new Map<string, string>();
    for (const part of folded)
      for (const who of part.kind === "queue" ? part.participants : [{ name: part.name, color: part.color }])
        named.set(who.name, who.color);
    const participants = [...named].map(([name, color]) => ({ name, color }));
    items.push({
      kind: "activity",
      key: "activity",
      label: participants.map((who) => who.name).join(", "),
      participants,
      parts: folded,
    });
  }
  input.notices.forEach((text, index) => {
    items.push({ kind: "notice", key: `notice-${index}`, text, align: true });
  });
  for (const request of input.waiting) {
    items.push({
      kind: "approval",
      key: request.id,
      id: request.id,
      agent: request.agent,
      title: request.title,
      shown: middleEllipsis(request.title, 72),
      pathLike: request.title.includes("/"),
      color: agentInk(members, request.agent),
    });
  }
  return items;
}
