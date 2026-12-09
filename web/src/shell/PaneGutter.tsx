import type { PointerEvent as ReactPointerEvent } from "react";

/**
 * The handle on a boundary between panes: a column edge (`x`) or the gap between stacked panes (`y`).
 * `begin` runs when a drag starts, measures what it needs, and returns what each move does with the
 * distance dragged since (px, right or down is positive). Double-click resets the boundary.
 */
export function PaneGutter({
  axis = "x",
  begin,
  onReset,
  className,
  active = true,
}: {
  axis?: "x" | "y";
  begin: (gutter: HTMLElement) => (delta: number) => void;
  onReset: () => void;
  className?: string;
  /** Off while the pane is not in the row, so the handle cannot be dragged or focused. */
  active?: boolean;
}) {
  const drag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.detail > 1) return;
    event.preventDefault();
    const start = axis === "x" ? event.clientX : event.clientY;
    const gutter = event.currentTarget;
    const move = begin(gutter);
    const previous = document.body.style.userSelect;
    document.body.style.userSelect = "none";
    // Capture keeps move and up events coming even over an iframe, and a release always ends the drag.
    gutter.setPointerCapture(event.pointerId);
    // The shell skips its width transition while this is set (see shell.css).
    gutter.setAttribute("data-dragging", "");
    const onMove = (pointer: PointerEvent) =>
      move((axis === "x" ? pointer.clientX : pointer.clientY) - start);
    const up = () => {
      document.body.style.userSelect = previous;
      gutter.removeAttribute("data-dragging");
      gutter.removeEventListener("pointermove", onMove);
      gutter.removeEventListener("pointerup", up);
      gutter.removeEventListener("pointercancel", up);
    };
    gutter.addEventListener("pointermove", onMove);
    gutter.addEventListener("pointerup", up);
    gutter.addEventListener("pointercancel", up);
  };

  return (
    <button
      type="button"
      className={`gutter gutter-${axis}${className ? ` ${className}` : ""}`}
      aria-label="Drag to resize, double-click to reset"
      aria-hidden={active ? undefined : true}
      tabIndex={active ? undefined : -1}
      onPointerDown={active ? drag : undefined}
      onDoubleClick={active ? onReset : undefined}
    />
  );
}

/** A column edge: the width at drag start plus the distance, clamped. `sign` is -1 for the right column. */
export const dragWidth =
  (width: number, sign: 1 | -1, min: number, max: number, onSize: (width: number) => void) =>
  () =>
  (delta: number) =>
    onSize(Math.min(max, Math.max(min, width + sign * delta)));
