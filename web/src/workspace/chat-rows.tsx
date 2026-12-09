import { type ChatFile, fileName, formatBytes, middleEllipsis, relativeTime, typeBadge } from "./chat";
import type { TranscriptPaint, TranscriptStep } from "./transcript";
import { agentStyle } from "./transcript-chrome";

/** One dot per agent in its roster color, ahead of a row that names them. */
export function AgentDots({ agents }: { agents: Array<{ name: string; color: string }> }) {
  return (
    <span className="thread-dots" aria-hidden="true">
      {agents.map((who) => (
        <span key={who.name} className="channel-dot" style={agentStyle(who.color)} title={who.name} />
      ))}
    </span>
  );
}

/**
 * `Read: src/fit.py` is how the trace stores a call.
 * The transcript shows `Read(src/fit.py)`. A sentence with spaces stays a sentence.
 */
export function toolCallLabel(label: string): string {
  const cut = label.indexOf(": ");
  if (cut <= 0) return label;
  const name = label.slice(0, cut).trim();
  const arg = label.slice(cut + 2).trim();
  if (!name || !arg || /\s/.test(name)) return label;
  return `${name}(${arg})`;
}

/** One dim line. Click opens the indented result. Closed until the reader asks. */
export function ToolRow({
  label,
  body,
  open,
  onToggle,
}: {
  label: string;
  body: string;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="tool-row">
      <button type="button" className="tool-row-line" aria-expanded={open} onClick={onToggle}>
        <span className="tool-mark" aria-hidden="true">
          ⏺
        </span>
        <span className="tool-label">{label}</span>
      </button>
      {open && body ? <pre className="tool-row-body">{body}</pre> : null}
    </div>
  );
}

/** One edit as a dim line. Click asks the workspace to open this path's diff. */
export function DiffChip({
  path,
  added,
  removed,
  onOpenDiff,
}: {
  path: string;
  added: number;
  removed: number;
  onOpenDiff: (path: string) => void;
}) {
  return (
    <button type="button" className="diff-chip" title={path} onClick={() => onOpenDiff(path)}>
      <span className="tool-mark" aria-hidden="true">
        ⏺
      </span>
      <span className="diff-chip-name">{`Edit(${fileName(path)})`}</span>
      <span className="diff-add">+{added}</span>
      <span className="diff-del">-{removed}</span>
    </button>
  );
}

/** Chat bubble: tool rows stay behind a quiet chip until the reader expands them. */
export function BubbleAgentSteps({
  messageId,
  steps,
  worked,
  transcript,
  paint,
}: {
  messageId: string;
  steps: TranscriptStep[];
  /** `15s`: how long the turn took. */
  worked?: string;
  /** Absolute path of this turn's saved transcript. */
  transcript?: string;
  paint: Pick<
    TranscriptPaint,
    "openSteps" | "onToggle" | "onOpenDiff" | "expandedActions" | "showActionsDefault" | "onToggleActions"
  >;
}) {
  if (steps.length === 0 && !worked && !transcript) return null;
  const copy = transcript ? <CopyTranscript path={transcript} /> : null;
  if (steps.length === 0) {
    return (
      <div className="channel-actions">
        {worked ? <span className="channel-worked">Worked {worked}</span> : null}
        {copy}
      </div>
    );
  }
  const expanded = paint.expandedActions[messageId] ?? paint.showActionsDefault;
  const errored = steps.some((step) => step.failed);
  const chipTitle = expanded
    ? errored
      ? "Hide actions (one failed)"
      : "Hide actions"
    : errored
      ? "Show actions (one failed)"
      : "Show actions";
  return (
    <div className="channel-actions">
      <button
        type="button"
        className="channel-actions-chip"
        aria-expanded={expanded}
        title={chipTitle}
        onClick={() => paint.onToggleActions(messageId)}
      >
        <span className="channel-actions-label">
          {worked ? `Worked ${worked}` : `Actions · ${steps.length}`}
        </span>
        <Chevron open={expanded} />
        {errored ? <span className="channel-actions-error" aria-hidden="true" /> : null}
      </button>
      {copy}
      {expanded ? (
        <TranscriptSteps
          messageId={messageId}
          steps={steps}
          openSteps={paint.openSteps}
          onToggle={paint.onToggle}
          onOpenDiff={paint.onOpenDiff}
        />
      ) : null}
    </div>
  );
}

function CopyTranscript({ path }: { path: string }) {
  return (
    <button
      type="button"
      className="channel-transcript"
      onClick={() => {
        void navigator.clipboard?.writeText(path);
      }}
    >
      Copy transcript path
    </button>
  );
}

/** Steps under one agent line. Both painters use this, so a tool opens the same way in either style. */
export function TranscriptSteps({
  messageId,
  steps,
  openSteps,
  onToggle,
  onOpenDiff,
}: {
  messageId: string;
  steps: TranscriptStep[];
  openSteps: Readonly<Record<string, boolean>>;
  onToggle: (messageId: string, stepKey: string) => void;
  onOpenDiff: (path: string) => void;
}) {
  return steps.map((step) =>
    step.kind === "edit" ? (
      <DiffChip
        key={step.key}
        path={step.path}
        added={step.added}
        removed={step.removed}
        onOpenDiff={onOpenDiff}
      />
    ) : (
      <ToolRow
        key={step.key}
        label={middleEllipsis(toolCallLabel(step.label), 72)}
        body={step.body}
        open={openSteps[`${messageId}:${step.key}`] === true}
        onToggle={() => onToggle(messageId, step.key)}
      />
    ),
  );
}

export function Chevron({ open }: { open?: boolean }) {
  return (
    <svg
      className={open ? "chevron open" : "chevron"}
      width="14"
      height="14"
      viewBox="0 0 16 16"
      aria-hidden="true"
    >
      <path
        d="M6 4l4 4-4 4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Portrait file card: type, name, size. A project path opens that file. */
export function AttachmentCard({
  file,
  onOpen,
  onRemove,
}: {
  file: ChatFile;
  onOpen?: (path: string) => void;
  onRemove?: () => void;
}) {
  return (
    <div className="attach-card">
      <button
        type="button"
        className="attach-card-open"
        onClick={() => {
          if (file.path) onOpen?.(file.path);
        }}
      >
        <span className="attach-badge">{typeBadge(file.name)}</span>
        <span className="attach-name">{file.name}</span>
        <span className="attach-size">{formatBytes(file.bytes)}</span>
      </button>
      {onRemove ? (
        <button type="button" className="attach-remove" aria-label={`Remove ${file.name}`} onClick={onRemove}>
          ×
        </button>
      ) : null}
    </div>
  );
}

/** Copy, and when the turn has a clock, how long ago it was sent. Hidden until the message is hovered. */
export function MessageActions({ text, time, align }: { text: string; time: number; align?: "end" }) {
  if (!text) return null;
  return (
    <div className={align === "end" ? "msg-actions end" : "msg-actions"}>
      <button
        type="button"
        className="msg-action"
        aria-label="Copy"
        onClick={() => {
          void navigator.clipboard?.writeText(text);
        }}
      >
        <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
          <rect
            x="5"
            y="5"
            width="8"
            height="8"
            rx="1.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
          />
          <path d="M4 11V3.5A1.5 1.5 0 0 1 5.5 2H11" fill="none" stroke="currentColor" strokeWidth="1.4" />
        </svg>
      </button>
      {time > 0 ? <span>{relativeTime(time)}</span> : null}
    </div>
  );
}
