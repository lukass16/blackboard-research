import type { Widget } from "@lilac/core/widgets";
import { relativeTime } from "../workspace/chat";

/** Who last changed the widget and when: the card's only trace of its history. `lead` is a kind's own state word. */
export function WidgetMeta({ widget, lead }: { widget: Widget; lead?: string }) {
  const updated = `Updated by ${widget.updatedBy} · ${relativeTime(Date.parse(widget.updatedAt))}`;
  return (
    <span className="widget-meta">
      {lead ? <span className="widget-state">{lead}</span> : null}
      {lead ? " · " : null}
      {updated}
    </span>
  );
}
