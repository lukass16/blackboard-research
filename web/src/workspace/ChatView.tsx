import { activityLine, foldActivity } from "@lilac/core/activity";
import { type ChannelThread, foldThreads } from "@lilac/core/channel-threads";
import type { ResearchGraph, RosterMember, Run, TraceEvent } from "@lilac/core/protocol";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Core } from "../core";
import { Logo } from "../home/Logo";
import { ChannelLogin } from "../plan-login";
import type { Prefs } from "../settings/prefs";
import { useNow } from "./activity-panel";
import { useApp } from "./app-context";
import { BubbleTranscript } from "./bubble-transcript";
import { type ChannelState, USER } from "./channel";
import { ChatMarkdown } from "./chat-markdown";
import type { InspectTarget } from "./inspect";
import { buildTranscript } from "./transcript";
import { pendingApprovals, turnsFrom } from "./turns";

/**
 * The project channel, or one thread of it. One event list. Chat paints cards. Code paints the `lilac chat` lines.
 * Worker reports fold up in Chat. Code shows each line. Queue, live work, and approvals follow.
 */

export function ChatView({
  core,
  members,
  channel,
  trace,
  notices,
  runs,
  graph,
  thread,
  onInspect,
  onLogin,
  showActionsDefault = false,
}: {
  core?: Core;
  members: RosterMember[];
  channel: ChannelState;
  trace: TraceEvent[];
  notices: string[];
  runs: Run[];
  graph?: ResearchGraph;
  /** The thread open in the pane. It paints its own lines in place of the channel's. */
  thread?: ChannelThread;
  onInspect: (target: InspectTarget) => void;
  /** Open the terminal on `claude auth login` or `codex login`. */
  onLogin?: (harness: "claude" | "codex") => Promise<void> | void;
  showActionsDefault?: Prefs["showActionsDefault"];
}) {
  const logRef = useRef<HTMLDivElement>(null);
  // Whether the view is at the bottom. Scrolling up to read stops the follow until the user returns or sends.
  const following = useRef(true);
  const { openWindow, experimental, openActivity, openThread } = useApp();
  const [openSteps, setOpenSteps] = useState<Record<string, boolean>>({});
  const [expandedActions, setExpandedActions] = useState<Record<string, boolean>>({});
  const waiting = useMemo(() => pendingApprovals(trace), [trace]);
  const turns = useMemo(() => turnsFrom(trace), [trace]);
  // Live line from the shared fold. Idle agents are absent, so a quiet channel draws nothing here.
  const activities = useMemo(() => foldActivity(trace), [trace]);
  const now = useNow(activities.length > 0);
  const working = activities.flatMap((activity) => {
    const member = members.find((item) => item.name === activity.agent);
    return member ? [{ member, activity }] : [];
  });
  const workingKey = working.map(({ activity }) => activity.agent).join("\0");
  const items = buildTranscript({
    messages: channel.messages,
    thread,
    members,
    turns,
    queue: channel.queue,
    working: working.map(({ member, activity }) => ({
      name: member.name,
      color: member.color,
      line: activityLine(activity, now),
    })),
    notices,
    waiting: waiting.map((request) => ({ id: request.id, agent: request.agent, title: request.title })),
  });

  // Keep the latest line in view as the channel grows, unless the user scrolled up to read.
  // Sending a line always jumps back down.
  // biome-ignore lint/correctness/useExhaustiveDependencies: new content is the trigger
  useEffect(() => {
    const log = logRef.current;
    if (channel.messages.at(-1)?.from === USER) following.current = true;
    if (log && following.current) log.scrollTop = log.scrollHeight;
  }, [channel, waiting, notices, workingKey]);

  // A finding is named by id in the text; show its summary instead of the slug.
  const labelOf = (target: InspectTarget, fallback: string) => {
    if (target.kind !== "finding") return fallback;
    for (const { tasks } of graph?.questions ?? [])
      for (const { findings } of tasks) {
        const found = findings.find((finding) => finding.id === target.id);
        if (found) return found.summary.length > 40 ? `${found.summary.slice(0, 40)}…` : found.summary;
      }
    return fallback;
  };

  const threadIds = useMemo(() => foldThreads(channel.messages).map((item) => item.id), [channel.messages]);

  // Markdown, with a project path still opening its window. A glued step becomes its own paragraph.
  const prose = (value: string) => (
    <ChatMarkdown
      text={value}
      runs={runs}
      threads={threadIds}
      experimental={experimental}
      labelOf={labelOf}
      onInspect={onInspect}
    />
  );

  // A bare notice still shows the empty mark. A message, a queue, or live work does not.
  const quiet = items.every((item) => item.kind === "notice" && item.align);

  // y / n / a answer the oldest pending approval, unless the composer (or any field) has the keys.
  useEffect(() => {
    if (waiting.length === 0) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable || target.closest("input, textarea, select"))
      ) {
        return;
      }
      const request = waiting[0];
      if (!request) return;
      const key = event.key.toLowerCase();
      const choice =
        key === "y"
          ? { allow: true }
          : key === "n"
            ? { allow: false }
            : key === "a"
              ? { allow: true, always: true }
              : undefined;
      if (!choice) return;
      event.preventDefault();
      void core?.call("permission/respond", { id: request.id, ...choice });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [waiting, core]);

  const paint = {
    prose,
    openSteps,
    onToggle: (messageId: string, stepKey: string) =>
      setOpenSteps((current) => ({
        ...current,
        [`${messageId}:${stepKey}`]: !current[`${messageId}:${stepKey}`],
      })),
    expandedActions,
    showActionsDefault: showActionsDefault ?? false,
    onToggleActions: (messageId: string) =>
      setExpandedActions((current) => {
        const open = current[messageId] ?? showActionsDefault ?? false;
        return { ...current, [messageId]: !open };
      }),
    onOpenDiff: (path: string) => openWindow({ kind: "diff", path }),
    onOpenActivity: openActivity,
    onRespond: (id: string, choice: { allow: boolean; always?: boolean }) => {
      void core?.call("permission/respond", { id, ...choice });
    },
    onOpenThread: openThread,
  };

  return (
    <div
      className="chat-view channel-chat"
      ref={logRef}
      onScroll={(event) => {
        const log = event.currentTarget;
        following.current = log.scrollHeight - log.scrollTop - log.clientHeight < 48;
      }}
    >
      <div className="chat-view-inner">
        {quiet && !thread ? (
          <div className="chat-empty">
            <Logo size={44} wordmark />
            <p>
              {members.length === 1
                ? `Send a paper. ${members[0].name} reads it, cuts its claims, and checks each one.`
                : "One channel. A line with no @ goes to the coordinator."}
            </p>
            <ChannelLogin core={core} members={members} onLogin={onLogin} />
          </div>
        ) : null}
        <BubbleTranscript items={items} paint={paint} />
      </div>
    </div>
  );
}
