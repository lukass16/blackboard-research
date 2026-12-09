import type { Widget } from "@lilac/core/widgets";

/**
 * The card's Save as artefact. The artefact is a snapshot, so once saved the bar links to it, and when the
 * widget has moved on since (`saved.rev < rev`) it also offers to update the copy. It shows on hover until saved.
 */
export function WidgetSave({
  widget,
  onSave,
  onOpen,
}: {
  widget: Widget;
  onSave: () => void;
  onOpen: (path: string) => void;
}) {
  const { saved } = widget;
  return (
    <div className="widget-save" data-saved={saved ? "" : undefined}>
      {saved ? (
        <button type="button" onClick={() => onOpen(saved.path)}>
          Saved · See artefact
        </button>
      ) : null}
      {!saved || saved.rev < widget.rev ? (
        <button type="button" onClick={onSave}>
          {saved ? "Update artefact" : "Save as artefact"}
        </button>
      ) : null}
    </div>
  );
}
