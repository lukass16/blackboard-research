import { type Progress, progressStatus, type Stage } from "@lilac/core/widgets";
import { type CSSProperties, useState } from "react";
import { Icon } from "../shell/Icon";
import { relativeTime } from "../workspace/chat";
import { WidgetMeta } from "./WidgetMeta";

/** The recent news under the stages: the newest few, not the whole log. */
const UPDATES_SHOWN = 5;

const STATUS_WORD = { active: "Working", idle: "Idle", complete: "Done" };

/** The tip sits over the stage it names, and turns toward the bar's middle at the far end so it stays inside. */
function tipPlace(at: number, count: number): CSSProperties {
  const start = (Math.max(at, 0) / count) * 100;
  return at * 2 >= count
    ? { right: `${100 - ((Math.max(at, 0) + 1) / count) * 100}%` }
    : { left: `${start}%` };
}

const who = (by: string) => (by === "you" ? "You" : by);

/** Progress on ongoing work: one bar of stages with no numbers. Hovering names the stage in hand, a click lists every stage and the latest updates. */
export function ProgressWidget({ progress }: { progress: Progress }) {
  const [open, setOpen] = useState(false);
  const { status, current } = progressStatus(progress);
  const at = current ? progress.stages.indexOf(current) : -1;

  return (
    <div className="widget widget-progress" data-status={status}>
      <header className="widget-head">
        <span className="channel-dot" aria-hidden="true" />
        <span className="widget-title">{progress.title}</span>
        <WidgetMeta widget={progress} lead={STATUS_WORD[status]} />
      </header>

      <button
        type="button"
        className="progress-bar"
        aria-expanded={open}
        aria-label={`Progress: ${current?.label ?? "done"}`}
        onClick={() => setOpen(!open)}
      >
        {progress.stages.map((stage) => (
          <span key={stage.id} className="progress-segment" data-state={stage.state} />
        ))}
        <span className="progress-tip" role="tooltip" style={tipPlace(at, progress.stages.length)}>
          {current?.label ?? "Done"}
        </span>
      </button>

      {open ? <ProgressDetail progress={progress} /> : null}
    </div>
  );
}

/** Every stage, and the newest few updates. */
export function ProgressDetail({ progress }: { progress: Progress }) {
  const updates = progress.log.slice(-UPDATES_SHOWN).reverse();
  return (
    <div className="progress-detail">
      <ol className="progress-stages" aria-label="Stages">
        {progress.stages.map((stage) => (
          <StageRow key={stage.id} stage={stage} />
        ))}
      </ol>
      <ol className="progress-updates" aria-label="Recent updates">
        {updates.map((entry) => (
          <li key={`${entry.at}-${entry.text}`}>
            <span className="progress-who">{who(entry.by)}</span>
            <span className="progress-what">{entry.text}</span>
            <time className="progress-when" dateTime={entry.at}>
              {relativeTime(Date.parse(entry.at))}
            </time>
          </li>
        ))}
      </ol>
    </div>
  );
}

function StageRow({ stage }: { stage: Stage }) {
  return (
    <li className="progress-stage" data-state={stage.state}>
      <span className="progress-mark" aria-hidden="true">
        {stage.state === "done" ? <Icon name="check" size={10} /> : null}
      </span>
      {stage.label}
    </li>
  );
}
