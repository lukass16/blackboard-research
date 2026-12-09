import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  canClose,
  closePane,
  isSidebarSection,
  movePane,
  type PaneLayout,
  type PaneState,
  panesIn,
  paneTitle,
  resetStack,
  toggleMinimized,
  zoomPane,
} from "../workspace/panes";
import { Icon } from "./Icon";
import { Tooltip } from "./Tooltip";

/**
 * The one window every pane is: a header (title, the view's own controls, then the shared layout actions)
 * over a body. The body adopts the pane's persistent `host` element, and the header its `slot`, so a pane
 * keeps its state (scroll, terminals, drafts) when it moves between areas or is minimized.
 */
export function PaneFrame({
  pane,
  layout,
  onLayout,
  onReset,
  host,
  slot,
  leading,
  extra,
  trailing,
  clearTrafficLights = false,
  clearWindowButtons = false,
  foldable = false,
  grow,
  maximized = false,
  onMaximize,
}: {
  pane: PaneState;
  layout: PaneLayout;
  onLayout: (next: PaneLayout) => void;
  onReset: () => void;
  host: HTMLElement;
  /** Where the view portals its own header controls (see pane-slot.tsx). */
  slot: HTMLElement;
  /** Before the title. */
  leading?: ReactNode;
  /** Pane-specific header content after the title. */
  extra?: ReactNode;
  /** After the layout actions: the side toggles and, on the centre pane, the tool toggles. */
  trailing?: ReactNode;
  /** The OS window controls (macOS traffic lights, Windows buttons) sit over this header. */
  clearTrafficLights?: boolean;
  clearWindowButtons?: boolean;
  /** The title (with a chevron) folds the pane to its header. The fold is saved with the layout, per project. */
  foldable?: boolean;
  /** Share of a sized side stack (see `PaneState.size`). Absent: the stylesheet decides. */
  grow?: number;
  /** Drawn over the whole window; the header button (or Esc) restores. */
  maximized?: boolean;
  onMaximize: () => void;
}) {
  const { id, area, minimized } = pane;
  // Portaled to the body at a fixed spot under the button: the pane is a size container that clips, so a
  // fixed menu inside it would be placed relative to the pane and cut off.
  const [menu, setMenu] = useState<{ top: number; right: number } | null>(null);
  const anchorRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const adoptHost = useCallback((body: HTMLDivElement | null) => body?.replaceChildren(host), [host]);
  const sectionRef = useRef<HTMLElement>(null);
  // The handlers below outlive a render; they read the layout as it is now.
  const latest = useRef({ layout, onLayout });
  latest.current = { layout, onLayout };

  // Pane zoom: pinch (a Ctrl + wheel in Chromium), Cmd/Ctrl + wheel, and Cmd/Ctrl +/−/0 while focus is inside.
  // A view that zooms itself marks its root `data-own-zoom`, and then the pane leaves the gesture to it.
  useEffect(() => {
    const section = sectionRef.current;
    if (!section) return;
    const ownZoom = () => section.querySelector(".pane-body [data-own-zoom]") !== null;
    const zoom = (factor: number) => latest.current.onLayout(zoomPane(latest.current.layout, id, factor));
    const onWheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey) || ownZoom()) return;
      event.preventDefault();
      zoom(Math.exp(-event.deltaY * 0.01));
    };
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || ownZoom()) return;
      const factor =
        event.key === "=" || event.key === "+"
          ? 1.1
          : event.key === "-"
            ? 1 / 1.1
            : event.key === "0"
              ? 0
              : undefined;
      if (factor === undefined) return;
      event.preventDefault();
      zoom(factor);
    };
    // Native listeners: React's wheel handler is passive and could not stop the browser's own zoom.
    section.addEventListener("wheel", onWheel, { passive: false });
    section.addEventListener("keydown", onKey);
    return () => {
      section.removeEventListener("wheel", onWheel);
      section.removeEventListener("keydown", onKey);
    };
  }, [id]);
  const adoptSlot = useCallback((el: HTMLSpanElement | null) => el?.replaceChildren(slot), [slot]);

  useEffect(() => {
    if (!menu) return;
    const close = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!anchorRef.current?.contains(target) && !menuRef.current?.contains(target)) setMenu(null);
    };
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [menu]);

  const title = paneTitle(pane);
  const run = (next: PaneLayout) => {
    setMenu(null);
    onLayout(next);
  };
  // The Channel stays central; side panes can swap columns.
  const moves: { area: "left" | "right"; label: string }[] =
    area === "main"
      ? []
      : [
          { area: "left", label: "Move to left sidebar" },
          { area: "right", label: "Move to right sidebar" },
        ];
  const closable = canClose(id);
  const sized = area !== "main" && panesIn(layout, area).some((item) => item.size !== undefined);
  const item = (label: string, onClick: () => void) => (
    <button key={label} type="button" role="menuitem" className="header-menu-item" onClick={onClick}>
      {label}
    </button>
  );

  return (
    <section
      ref={sectionRef}
      className={`pane${minimized ? " is-minimized" : ""}${maximized ? " is-maximized" : ""}`}
      style={
        minimized
          ? undefined
          : isSidebarSection(id)
            ? // A dragged sidebar section keeps its height without growing, so spare space stays at the foot.
              pane.size === undefined
              ? undefined
              : { flex: `0 1 ${pane.size}px`, maxHeight: "none" }
            : grow === undefined
              ? undefined
              : { flex: `${grow} 1 0`, maxHeight: "none" }
      }
      aria-label={title}
      data-pane={id}
      data-area={area}
    >
      <header
        className={`pane-toolbar${clearTrafficLights ? " clear-traffic-lights" : ""}${clearWindowButtons ? " clear-window-buttons" : ""}`}
      >
        {leading}
        {foldable ? (
          <button
            type="button"
            className="pane-title section-toggle"
            aria-expanded={!minimized}
            onClick={() => run(toggleMinimized(layout, id))}
          >
            <span className={minimized ? "section-chevron" : "section-chevron open"}>
              <Icon name="chevron" size={12} />
            </span>
            {title}
          </button>
        ) : (
          <span className="pane-title">{title}</span>
        )}
        {minimized ? null : extra}
        {minimized ? null : <span className="pane-controls" ref={adoptSlot} />}
        {isSidebarSection(id) ? null : (
          <div className="pane-actions">
            {minimized ? (
              <Tooltip label="Restore" place="end">
                <button
                  type="button"
                  className="header-toggle"
                  aria-label={`Restore ${title}`}
                  onClick={() => run(toggleMinimized(layout, id))}
                >
                  <Icon name="restore" />
                </button>
              </Tooltip>
            ) : (
              <Tooltip label={maximized ? "Restore layout (Esc)" : "Fill the window"} place="end">
                <button
                  type="button"
                  className={maximized ? "header-toggle on" : "header-toggle"}
                  aria-label={maximized ? `Restore ${title} to the layout` : `Fill the window with ${title}`}
                  onClick={() => {
                    setMenu(null);
                    onMaximize();
                  }}
                >
                  <Icon name={maximized ? "restore" : "maximize"} />
                </button>
              </Tooltip>
            )}
            <div className="pane-menu-anchor" ref={anchorRef}>
              <Tooltip label="Pane actions" place="end">
                <button
                  type="button"
                  className={menu ? "header-toggle on" : "header-toggle"}
                  aria-label={`${title} actions`}
                  aria-haspopup="menu"
                  aria-expanded={menu !== null}
                  onClick={(event) => {
                    const box = event.currentTarget.getBoundingClientRect();
                    setMenu(menu ? null : { top: box.bottom + 4, right: window.innerWidth - box.right });
                  }}
                >
                  <Icon name="overflow" />
                </button>
              </Tooltip>
            </div>
            {closable ? (
              <Tooltip label="Close" place="end">
                <button
                  type="button"
                  className="header-toggle"
                  aria-label={`Close ${title}`}
                  onClick={() => run(closePane(layout, id))}
                >
                  <Icon name="close" />
                </button>
              </Tooltip>
            ) : null}
          </div>
        )}
        {trailing}
      </header>
      {minimized ? null : (
        <div className="pane-body" ref={adoptHost} style={pane.zoom ? { zoom: pane.zoom } : undefined} />
      )}
      {menu
        ? createPortal(
            <div className="header-menu is-fixed" role="menu" style={menu} ref={menuRef}>
              {minimized || area === "main" ? null : item("Minimize", () => run(toggleMinimized(layout, id)))}
              {moves
                .filter((move) => move.area !== area)
                .map((move) => item(move.label, () => run(movePane(layout, id, move.area))))}
              {sized ? item("Reset heights in this column", () => run(resetStack(layout, area))) : null}
              {item("Restore default layout", () => {
                setMenu(null);
                onReset();
              })}
            </div>,
            document.body,
          )
        : null}
    </section>
  );
}
