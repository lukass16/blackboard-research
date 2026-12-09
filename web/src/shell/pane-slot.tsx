import { createContext, type ReactNode, useContext } from "react";
import { createPortal } from "react-dom";

/** The header slot of the pane a view is shown in. Absent outside a pane (a test, a standalone viewer). */
export const PaneSlot = createContext<HTMLElement | null>(null);

/**
 * A view's own controls (compare picker, zoom, a toggle). In a pane they join the pane's one header, so a
 * pane never stacks a second toolbar under it; outside a pane they sit inline above the view.
 */
export function PaneControls({ children }: { children: ReactNode }) {
  const slot = useContext(PaneSlot);
  return slot ? createPortal(children, slot) : <div className="pane-controls-inline">{children}</div>;
}
