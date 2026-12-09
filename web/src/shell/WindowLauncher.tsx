import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  MORE_WINDOWS,
  type OpenWindow,
  toggleWindows,
  type WindowKind,
  type WindowParams,
  windowAbout,
  windowId,
  windowLabel,
} from "../workspace/windows";
import { Icon, type IconName } from "./Icon";
import { shortcutText } from "./Tooltip";

// Icon for a window kind; a run's log shares the runs icon, and a report or brief is a document.
export const windowIcon = (kind: WindowKind): IconName =>
  kind === "runLog"
    ? "runs"
    : kind === "missing" || kind === "report" || kind === "brief" || kind === "cost" || kind === "empty"
      ? "file"
      : kind === "rosterWindow"
        ? "agents"
        : kind;

/**
 * The one "Open window" button, atop the left sidebar. It opens a flyout to its right listing every window
 * as icon + word; hovering one explains it in a side box. Clicking opens the window in its usual place (or
 * shows it when open); an open one carries a check and an × to close it. Rarer windows show only with `showAll`.
 */
export function WindowLauncher({
  experimental,
  showAll = false,
  open,
  onShow,
  onClose,
}: {
  experimental: boolean;
  /** Settings > Show all windows: also list `MORE_WINDOWS`. */
  showAll?: boolean;
  open: OpenWindow[];
  onShow: (params: WindowParams) => void;
  onClose: (params: WindowParams) => void;
}) {
  const [shown, setShown] = useState(false);
  const [hover, setHover] = useState<{ kind: WindowKind; top: number }>();
  const [at, setAt] = useState<{ left: number; top: number }>();
  const button = useRef<HTMLButtonElement>(null);
  const flyout = useRef<HTMLDivElement>(null);

  // The flyout is portaled to <body> (a pane's container would clip it) and sits just right of the button.
  useLayoutEffect(() => {
    if (!shown || !button.current) return;
    const rect = button.current.getBoundingClientRect();
    setAt({ left: rect.right + 6, top: rect.top });
  }, [shown]);

  // A click outside or Esc closes it; Esc stops here so it does not also restore a filled pane.
  useEffect(() => {
    if (!shown) return;
    const close = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!flyout.current?.contains(target) && !button.current?.contains(target)) setShown(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setShown(false);
      button.current?.focus();
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", closeOnEscape, true);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", closeOnEscape, true);
    };
  }, [shown]);

  const about = hover ? windowAbout(hover.kind) : undefined;
  const windows = toggleWindows(experimental).filter(({ kind }) => showAll || !MORE_WINDOWS.includes(kind));
  // One window's row: open (or show) on click, a check and an × while it is open.
  const row = (params: WindowParams): ReactNode => {
    // Knowledge is a launcher, not a toggle: it never shows a check or ×. Its window closes from its own ×.
    const isOpen = params.kind !== "knowledge" && open.some((window) => window.id === windowId(params));
    const label = windowLabel(params);
    return (
      <div
        key={params.kind}
        className={isOpen ? "window-item is-open" : "window-item"}
        onPointerEnter={(event) => setHover({ kind: params.kind, top: event.currentTarget.offsetTop })}
      >
        <button
          type="button"
          role="menuitem"
          className="window-item-open"
          onClick={() => {
            setShown(false);
            onShow(params);
          }}
        >
          <Icon name={windowIcon(params.kind)} size={14} />
          <span className="window-item-label">{label}</span>
          {params.kind === "terminal" ? <kbd>{shortcutText("mod+J")}</kbd> : null}
          {isOpen ? <Icon name="check" size={13} /> : null}
        </button>
        {isOpen ? (
          <button
            type="button"
            className="window-item-close"
            aria-label={`Close ${label}`}
            onClick={() => onClose(params)}
          >
            <Icon name="close" size={12} />
          </button>
        ) : null}
      </div>
    );
  };
  return (
    <>
      <button
        ref={button}
        type="button"
        className={shown ? "window-launcher on" : "window-launcher"}
        aria-haspopup="menu"
        aria-expanded={shown}
        onClick={() => setShown(!shown)}
      >
        <Icon name="plus" size={14} />
        Open window
      </button>
      {shown && at
        ? createPortal(
            <div
              ref={flyout}
              className="window-flyout"
              role="menu"
              aria-label="Windows"
              style={at}
              onPointerLeave={() => setHover(undefined)}
            >
              {windows.map(row)}
              {about && hover ? (
                <div className="window-about" role="tooltip" style={{ top: hover.top }}>
                  {about}
                </div>
              ) : null}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
