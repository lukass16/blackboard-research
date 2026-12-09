import type { Widget, WidgetKind, WidgetOp } from "@lilac/core/widgets";
import { ProgressWidget } from "./ProgressWidget";
import { TableWidget } from "./TableWidget";

export type WidgetBodyProps = {
  widget: Widget;
  apply: (ops: WidgetOp[]) => Promise<string | undefined>;
  /** In the chat the widget is a glance: it shows a few rows and expands in place. */
  compact?: boolean;
};

// One view per kind. A new kind adds its component here (and its entry in the core's `WIDGET_KINDS`).
const VIEWS: {
  [K in WidgetKind]: (props: WidgetBodyProps & { widget: Extract<Widget, { kind: K }> }) => React.ReactNode;
} = {
  table: ({ widget, apply, compact }) => (
    <TableWidget table={widget} apply={apply} limit={compact ? CARD_ROWS : undefined} />
  ),
  progress: ({ widget }) => <ProgressWidget progress={widget} />,
};

/** A card shows this many rows before it offers the rest. */
const CARD_ROWS = 8;

export function WidgetBody(props: WidgetBodyProps) {
  const View = VIEWS[props.widget.kind] as (props: WidgetBodyProps) => React.ReactNode;
  return View(props);
}

/** A cell this long is prose, so its card takes more of the chat. */
const LONG_TEXT = 48;

/** Whether the card should be wider than usual: a table with a long text cell. */
export const needsRoom = (widget: Widget) =>
  widget.kind === "table" &&
  widget.rows.some((row) =>
    Object.values(row.cells).some((cell) => typeof cell === "string" && cell.length > LONG_TEXT),
  );
