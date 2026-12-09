import type { ChannelThread } from "@lilac/core/channel-threads";
import type { ChannelMessage, RosterMember } from "@lilac/core/protocol";
import { themeColor } from "../theme-color";
import { shortAgo } from "./chat";
import { isStoppable } from "./thread-loop";

/** One thread in the sidebar. `active`: an agent is running a turn in it. `idle`: open, nobody working. */
export type ThreadRow = {
  id: string;
  topic: string;
  status: "active" | "idle" | "done";
  participants: Array<{ name: string; color: string }>;
  /** The one quiet line at the right: `now` while an agent works, else how long ago it last moved. */
  meta: string;
  /** Who is working, for the row's hover text. Empty when nobody is. */
  working: string[];
  /** The last word was an agent's, to the user, and the thread is still open. */
  waiting: boolean;
  /** A loop's round as `2/4`, while it runs. */
  round?: string;
  /** A loop still running, so the row offers Stop. */
  stoppable: boolean;
};

export type ThreadList = {
  /** Open threads, active first, then by latest line. */
  open: ThreadRow[];
  /** Closed threads, newest first. They fold under one row. */
  done: ThreadRow[];
};

/** The thread's newest line is an agent speaking to the user, so the ball is in the user's court. */
function endsOnAgent(messages: readonly ChannelMessage[], thread: string): boolean {
  const last = messages.findLast(
    (message) => message.thread === thread && message.kind !== "notice" && message.kind !== "thread",
  );
  return last !== undefined && last.from !== "user" && last.to === "user";
}

/**
 * The sidebar's threads, from the folded transcript. "Active" and "idle" are not stored: they come from
 * who is running a turn now, as for tasks. The sidebar's one search box matches topic, `#id`, and member names.
 */
export function threadList(input: {
  threads: readonly ChannelThread[];
  members: readonly RosterMember[];
  /** Thread id → agents running a turn in it. */
  running?: Record<string, string[]>;
  /** The transcript, to see which open threads end on an agent's word to the user. */
  messages?: readonly ChannelMessage[];
  query?: string;
  now?: number;
}): ThreadList {
  const needle = (input.query ?? "").trim().toLowerCase().replace(/^#/, "");
  const now = input.now ?? Date.now();
  const rows = input.threads
    .filter(
      (thread) =>
        !needle ||
        thread.topic.toLowerCase().includes(needle) ||
        thread.id.toLowerCase().includes(needle) ||
        thread.participants.some((name) => name.toLowerCase().includes(needle)),
    )
    .map((thread) => {
      const working = input.running?.[thread.id] ?? [];
      const status: ThreadRow["status"] =
        thread.status === "closed" ? "done" : working.length > 0 ? "active" : "idle";
      const row: ThreadRow = {
        id: thread.id,
        topic: thread.topic,
        status,
        participants: thread.participants.map((name) => ({
          name,
          color: themeColor(input.members.find((member) => member.name === name)?.color ?? "var(--muted)"),
        })),
        meta: status === "active" ? "now" : shortAgo(thread.last, now),
        working,
        waiting: status === "idle" && endsOnAgent(input.messages ?? [], thread.id),
        round: isStoppable(thread) ? `${thread.round}/${thread.workflow?.maxRounds}` : undefined,
        stoppable: isStoppable(thread),
      };
      return { row, last: thread.last };
    })
    .sort((a, b) => b.last - a.last);
  const open = rows.filter(({ row }) => row.status !== "done");
  return {
    open: [
      ...open.filter(({ row }) => row.status === "active"),
      ...open.filter(({ row }) => row.status === "idle"),
    ].map(({ row }) => row),
    done: rows.filter(({ row }) => row.status === "done").map(({ row }) => row),
  };
}
