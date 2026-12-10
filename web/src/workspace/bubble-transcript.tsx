import { ClaimGraph } from "../claims/ClaimGraph";
import { ChatGraph } from "../graph/ChatGraph";
import { Icon } from "../shell/Icon";
import { WidgetCard } from "../widgets/WidgetCard";
import { ActivitySpinner } from "./activity-panel";
import { formatBytes } from "./chat";
import { AgentDots, BubbleAgentSteps, Chevron } from "./chat-rows";
import { FileIcon } from "./FileIcon";
import { fileKind } from "./file-kind";
import { ProposalCard } from "./ProposalCard";
import type { TranscriptItem, TranscriptPaint } from "./transcript";
import { agentStyle, TranscriptClock, toStyle } from "./transcript-chrome";

/** `to @A, @B`, each name in its own roster color. */
function AddressChip({ item }: { item: Extract<TranscriptItem, { kind: "user" | "agent" }> }) {
  return (
    <span className="channel-to" title={item.tip}>
      to{" "}
      {(item.recipients ?? []).map((who, index) => (
        <span key={who.name}>
          {index > 0 ? ", " : ""}
          <span className="channel-chip" style={toStyle(who.color)}>
            @{who.name}
          </span>
        </span>
      ))}
    </span>
  );
}

/**
 * The channel: agent replies flow inline (colored marker and name, text below at full width); the user keeps bubbles.
 * Tool rows collapse behind an Actions chip. Approvals stay on the column.
 */
export function BubbleTranscript({ items, paint }: { items: TranscriptItem[]; paint: TranscriptPaint }) {
  return (
    <div className="channel-log">
      {items.map((item) => (
        <BubbleItem key={item.key} item={item} paint={paint} />
      ))}
    </div>
  );
}

/** One row of the channel. */
function BubbleItem({ item, paint }: { item: TranscriptItem; paint: TranscriptPaint }) {
  if (item.kind === "notice") return <p className="channel-notice">{item.text}</p>;
  if (item.kind === "activity") {
    // Queues and live work: one quiet row. Opening it lists each line.
    return (
      <details className="channel-fold">
        <summary>
          <Chevron />
          <AgentDots agents={item.participants} />
          <span className="fold-label">{item.label}</span>
        </summary>
        <div className="fold-body">
          {item.parts.map((part) => (
            <BubbleItem key={part.key} item={part} paint={paint} />
          ))}
        </div>
      </details>
    );
  }
  if (item.kind === "queue")
    return (
      <p className="channel-notice channel-left">
        <AgentDots agents={item.participants} />
        {item.text}
      </p>
    );
  if (item.kind === "user") {
    // The person's lines stay bubbles; only agent replies flow inline.
    return (
      <div className="channel-outgoing" data-quote-source="You">
        {/* The clock sits beside the bubble and shows on hover. */}
        <TranscriptClock text={item.clock} iso={item.iso} />
        <div className="channel-user">
          {item.label ? <AddressChip item={item} /> : null}
          {item.files?.map((file) => (
            <div key={file.name} className="channel-attached">
              <FileIcon kind={fileKind(file.name)} />
              <span>{file.name}</span>
              <span className="channel-attached-size">{formatBytes(file.bytes)}</span>
            </div>
          ))}
          {item.text ? <div className="channel-prose">{paint.prose(item.text)}</div> : null}
        </div>
      </div>
    );
  }
  if (item.kind === "agent") {
    return (
      <article className="channel-msg" data-quote-source={item.name} style={agentStyle(item.color)}>
        <header className="channel-who">
          <span className="channel-dot" aria-hidden="true" />
          <span className="channel-name">{item.name}</span>
          {item.lead ? <span className="lead-badge">lead</span> : null}
          {item.engine ? <span className="channel-engine">{item.engine}</span> : null}
          {item.label ? <AddressChip item={item} /> : null}
          <TranscriptClock text={item.clock} iso={item.iso} />
        </header>
        <div className="channel-body">
          <div className="channel-prose">{paint.prose(item.text)}</div>
          {/* The completion condition is a detail: it shows with the steps, not by default. */}
          {item.doneWhen && (paint.expandedActions[item.key] ?? paint.showActionsDefault) ? (
            <p className="channel-done">Done when {item.doneWhen}</p>
          ) : null}
          {item.proposal ? <ProposalCard id={item.proposal} /> : null}
          {item.graph ? <ChatGraph graph={item.graph} /> : null}
          {item.paper ? <ClaimGraph path={item.paper} /> : null}
          {item.widget ? <WidgetCard id={item.widget.id} live={item.widget.live} /> : null}
          <BubbleAgentSteps
            messageId={item.key}
            steps={item.steps}
            worked={item.worked}
            transcript={item.transcript}
            paint={paint}
          />
        </div>
      </article>
    );
  }
  if (item.kind === "conversation") {
    // Agent-to-agent traffic: one quiet row. Expanding it reads every line in place.
    return (
      <details className="channel-fold">
        <summary>
          <Chevron />
          <AgentDots agents={item.participants} />
          <span className="fold-label">{item.label}</span>
        </summary>
        <div className="fold-body">
          {item.messages.map((message) => (
            <div
              key={message.id}
              className="fold-line"
              data-quote-source={message.from}
              style={agentStyle(message.color)}
            >
              <span className="channel-to">
                <span className="channel-name">{message.from}</span>{" "}
                {message.to ? (
                  <span className="channel-chip" style={toStyle(message.toColor)}>
                    to @{message.to}
                  </span>
                ) : (
                  "status"
                )}
              </span>
              <div className="channel-prose">{paint.prose(message.text)}</div>
              {message.doneWhen && (paint.expandedActions[message.id] ?? paint.showActionsDefault) ? (
                <p className="channel-done">Done when {message.doneWhen}</p>
              ) : null}
            </div>
          ))}
        </div>
      </details>
    );
  }
  if (item.kind === "thread") {
    // One card where the thread started: icon and topic, a muted first line, then who, how many, when.
    // The card opens the thread in the pane; the closing summary stays under it.
    return (
      <div className="channel-thread" data-status={item.status}>
        <button type="button" className="thread-card" onClick={() => paint.onOpenThread(item.id)}>
          <span className="thread-head">
            <Icon name="thread" size={14} />
            <span>{item.topic}</span>
          </span>
          {item.opening ? <p className="thread-opening">{item.opening}</p> : null}
          <span className="thread-foot">
            <AgentDots agents={item.participants} />
            <span>
              {item.status === "closed" ? "Done · " : ""}
              {item.replies} {item.replies === 1 ? "reply" : "replies"}
              {item.clock ? ` · ${item.clock}` : ""}
            </span>
          </span>
        </button>
        {item.summary ? <div className="thread-summary">{paint.prose(item.summary)}</div> : null}
      </div>
    );
  }
  if (item.kind === "working") {
    return (
      <button
        type="button"
        className="channel-working"
        data-quote-source={item.name}
        style={agentStyle(item.color)}
        onClick={() => paint.onOpenActivity(item.name)}
      >
        <ActivitySpinner color={item.color} />
        <span className="channel-name">{item.name}</span>
        <span>{item.line}</span>
      </button>
    );
  }
  return (
    <div className="permission" data-quote-source={item.agent} style={agentStyle(item.color)}>
      <p title={item.title}>
        <span className="channel-name">@{item.agent}</span> wants to{" "}
        <span className={item.pathLike ? "permission-path" : undefined}>{item.shown}</span>
      </p>
      <div className="permission-actions">
        <button type="button" className="approve" onClick={() => paint.onRespond(item.id, { allow: true })}>
          Approve
        </button>
        <button type="button" onClick={() => paint.onRespond(item.id, { allow: false })}>
          Deny
        </button>
        <button type="button" onClick={() => paint.onRespond(item.id, { allow: true, always: true })}>
          Always
        </button>
      </div>
    </div>
  );
}
