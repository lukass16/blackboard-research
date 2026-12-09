import { shortcutText, Tooltip } from "./Tooltip";

/** A side pane in a pane toolbar: outline always, the panel filled while that pane is showing. */
export function PaneIcon({ side, filled }: { side: "left" | "right"; filled: boolean }) {
  const panel = side === "left" ? "M2.2 3.2h3.6v9.6H2.2z" : "M10.2 3.2h3.6v9.6h-3.6z";
  const rule = side === "left" ? "M6.2 2.6v10.8" : "M9.8 2.6v10.8";
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      {filled ? <path d={panel} fill="currentColor" /> : null}
      <rect
        x="1.75"
        y="2.25"
        width="12.5"
        height="11.5"
        rx="1.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
      />
      <path d={rule} fill="none" stroke="currentColor" strokeWidth="1.3" />
    </svg>
  );
}

/**
 * One side-pane toggle, in the channel toolbar. It stays put when its pane collapses,
 * and the same button reopens an auto-collapsed pane.
 */
export function PaneToggle({
  side,
  open,
  onToggle,
}: {
  side: "left" | "right";
  open: boolean;
  onToggle: () => void;
}) {
  const label = `Toggle ${side} sidebar`;
  const shortcut = side === "left" ? "mod+B" : "mod+alt+B";
  return (
    <Tooltip label={label} shortcut={shortcutText(shortcut)} place="end">
      <button
        type="button"
        className={open ? "pane-toggle on" : "pane-toggle"}
        aria-pressed={open}
        aria-label={label}
        aria-keyshortcuts={side === "left" ? "Control+B Meta+B" : "Control+Alt+B Meta+Alt+B"}
        onClick={onToggle}
      >
        <PaneIcon side={side} filled={open} />
      </button>
    </Tooltip>
  );
}
