import type { ChannelThread } from "@lilac/core/channel-threads";
import type { RosterMember } from "@lilac/core/protocol";
import { type CSSProperties, useState } from "react";
import type { Core } from "../core";
import { Icon } from "../shell/Icon";
import { themeColor } from "../theme-color";
import { ThreadEdit } from "./ThreadEdit";
import { isStoppable, loopChip, sweepRound, sweepSteps } from "./thread-loop";

/**
 * Top of an open thread, in place of the channel's own chrome: a way back, the title, who is in it,
 * and a control to add another agent. A loop or a sweep adds where it stands and a Stop, and Continue when it is paused at its limit. A closed thread is read-only,
 * so it has neither control.
 */
export function ThreadHeader({
  core,
  thread,
  members,
  onBack,
  onStop,
  onContinue,
}: {
  core?: Core;
  thread: ChannelThread;
  members: RosterMember[];
  onBack: () => void;
  onStop: (id: string) => void;
  onContinue: (id: string) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string>();
  const inside = thread.participants.flatMap((name) => members.find((member) => member.name === name) ?? []);
  const outside = members.filter((member) => !thread.participants.includes(member.name));

  // Joining only adds the agent to the thread. It reads the history when it is next addressed.
  const invite = (name: string) => {
    setError(undefined);
    core?.call("channel/thread/invite", { from: "user", id: thread.id, names: [name] }).then(
      () => setAdding(false),
      (reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)),
    );
  };

  const chip = loopChip(thread);
  const steps = sweepSteps(thread);

  return (
    <header className="thread-header">
      <button type="button" className="thread-back" onClick={onBack}>
        <Icon name="chevronLeft" size={14} />
        Back to channel
      </button>
      <h2 className="thread-title">
        <Icon name="thread" size={14} />
        <span>{thread.topic}</span>
        <span className="thread-id">#{thread.id}</span>
        {thread.status === "open" ? (
          <button
            type="button"
            className="thread-edit"
            aria-label="Edit thread"
            onClick={() => setEditing(true)}
          >
            <Icon name="edit" size={13} />
          </button>
        ) : null}
      </h2>
      {editing ? (
        <ThreadEdit core={core} thread={thread} members={members} onClose={() => setEditing(false)} />
      ) : null}
      {chip ? <p className="thread-loop">{chip}</p> : null}
      {/* At its Task's limit the workflow waits for a person. The reason is the notice in the thread. */}
      {thread.paused && thread.status === "open" ? (
        <p className="thread-loop thread-paused" title={thread.paused}>
          Paused at its limit
          <button type="button" onClick={() => onContinue(thread.id)}>
            Continue
          </button>
        </p>
      ) : null}
      {steps ? (
        <ol className="thread-loop thread-stages" aria-label="Sweep stages">
          {steps.map((step) => (
            <li
              key={step.label}
              data-state={step.state}
              aria-current={step.state === "now" ? "step" : undefined}
            >
              {step.label}
            </li>
          ))}
          <li className="thread-round-note">{sweepRound(thread)}</li>
        </ol>
      ) : null}
      <div className="thread-people">
        {inside.map((member) => (
          <span
            key={member.name}
            className="thread-person"
            style={{ "--agent-color": themeColor(member.color) } as CSSProperties}
          >
            <span className="channel-dot" aria-hidden="true" />
            {member.name}
          </span>
        ))}
        {thread.status === "open" ? (
          <span className="thread-add-wrap">
            <button
              type="button"
              className="thread-add"
              aria-label="Add agent to thread"
              aria-expanded={adding}
              onClick={() => setAdding((open) => !open)}
            >
              <Icon name="plus" size={12} />
            </button>
            {adding ? (
              <div className="thread-add-menu" role="menu">
                {outside.map((member) => (
                  <button
                    key={member.name}
                    type="button"
                    role="menuitem"
                    className="thread-add-option"
                    style={{ "--agent-color": themeColor(member.color) } as CSSProperties}
                    onClick={() => invite(member.name)}
                  >
                    <span className="channel-dot" aria-hidden="true" />
                    {member.name}
                    <span className="mention-role">{member.role}</span>
                  </button>
                ))}
                {outside.length === 0 ? (
                  <p className="thread-add-empty">Everyone is already in this thread.</p>
                ) : null}
                {error ? <p className="thread-add-error">{error}</p> : null}
              </div>
            ) : null}
          </span>
        ) : null}
        {isStoppable(thread) ? (
          <button type="button" className="thread-stop" onClick={() => onStop(thread.id)}>
            Stop
          </button>
        ) : null}
      </div>
    </header>
  );
}
