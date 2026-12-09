import { activityLine, contextFill } from "@lilac/core/activity";
import type { AgentActivity } from "@lilac/core/protocol";
import { type CSSProperties, useEffect, useState } from "react";
import { fileName } from "./chat";

/** Tick once a second while someone is working. The clock is local. The snapshot still comes from the trace. */
export function useNow(ticking: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [ticking]);
  return now;
}

/** Accent-colored spinner for a working agent. Idle callers do not render it. */
export function ActivitySpinner({ color }: { color?: string }) {
  return (
    <span
      className="activity-spinner"
      style={{ "--agent-color": color ?? "var(--muted)" } as CSSProperties}
      aria-hidden="true"
    />
  );
}

/**
 * Compact detail for one working agent: the task, the last tool calls, files, helpers, and Stop.
 * Tool rows stay one line. Stop asks the core to cancel the session.
 */
export function ActivityPanel({
  activity,
  color,
  now,
  onClose,
  onStop,
}: {
  activity: AgentActivity;
  color?: string;
  now: number;
  onClose: () => void;
  onStop: () => void;
}) {
  const line = activityLine(activity, now);
  // The line above has the token count. This is how full the model's window is.
  const fill = activity.usage && contextFill(activity.usage);
  return (
    <aside className="activity-panel" style={{ "--agent-color": color ?? "var(--muted)" } as CSSProperties}>
      <header className="activity-panel-head">
        <ActivitySpinner color={color} />
        <span className="activity-panel-name">{activity.agent}</span>
        <button type="button" className="activity-panel-close" onClick={onClose} aria-label="Close">
          ×
        </button>
      </header>
      <p className="activity-panel-line">{line}</p>
      {fill ? (
        <p className="activity-context">
          <span
            className="context-bar"
            data-high={fill.percent >= 80}
            style={{ "--fill": `${Math.min(100, fill.percent)}%` } as CSSProperties}
          />
          {fill.percent}% of {fill.size} token window
        </p>
      ) : null}
      <p className="activity-panel-task">{activity.task}</p>
      {activity.tools.length > 0 ? (
        <ul className="activity-tools">
          {activity.tools.map((tool) => (
            <li key={tool.id}>
              <span>{tool.label}</span>
              <span className="activity-tool-status">{tool.status}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {activity.files.length > 0 ? (
        <ul className="activity-files">
          {activity.files.map((path) => (
            <li key={path} title={path}>
              {fileName(path)}
            </li>
          ))}
        </ul>
      ) : null}
      {activity.subagents.length > 0 ? (
        <ul className="activity-spawns">
          {activity.subagents.map((spawn) => (
            <li key={spawn.id}>
              <span>{spawn.type}</span>
              <span className="activity-tool-status">{spawn.status}</span>
              {spawn.description ? <span className="activity-spawn-note">{spawn.description}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
      <button type="button" className="activity-stop" onClick={onStop}>
        Stop
      </button>
    </aside>
  );
}
