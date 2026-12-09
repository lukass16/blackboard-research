import { pasteChipLabel } from "@lilac/core/attachments";
import type { ReactNode, RefObject } from "react";
import { useEffect, useRef } from "react";
import { quoteChipSource, quotePreview } from "./quote";
import { agentStyle } from "./transcript-chrome";

/** Clipboard text or Ctrl+L selection shown as a composer chip. */
export type PasteChipPaste = {
  text: string;
  lines: number;
  source?: string;
};

/** Full pasted or quoted text. Opens on chip click; closes on Escape, outside click, or the header ×. */
function PastePopover({
  open,
  onClose,
  label,
  chipRef,
  children,
}: {
  open: boolean;
  onClose: () => void;
  label: string;
  chipRef: RefObject<HTMLElement | null>;
  children: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: Event) => {
      if (event instanceof KeyboardEvent) {
        if (event.key === "Escape") onClose();
        return;
      }
      if (!chipRef.current?.contains(event.target as Node)) onClose();
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", dismiss);
    };
  }, [chipRef, onClose, open]);

  if (!open) return null;
  return (
    <div className="paste-popover" role="dialog" aria-label={label}>
      <div className="paste-popover-head">
        <button type="button" className="paste-popover-close" aria-label="Close preview" onClick={onClose}>
          ×
        </button>
      </div>
      <pre className="paste-popover-body">{children}</pre>
    </div>
  );
}

/** Context pill for a long paste or a Ctrl+L selection. The chip remove × is separate from the preview close. */
export function PasteChip({
  paste,
  open,
  onToggle,
  onClose,
  onRemove,
  sourceColor,
}: {
  paste: PasteChipPaste;
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  onRemove: () => void;
  /** Roster color when the quote came from an agent. */
  sourceColor?: string;
}) {
  const chipRef = useRef<HTMLSpanElement>(null);
  const quote = paste.source;
  const previewLabel = quote ? `Selection from ${quote}` : "Pasted text";
  return (
    <span
      ref={chipRef}
      className={quote ? "file-chip paste-chip quote-chip" : "file-chip paste-chip"}
      data-open={open ? "" : undefined}
    >
      <button type="button" className="file-chip-paste" aria-expanded={open} onClick={onToggle}>
        {quote ? (
          <>
            <span className="file-chip-name">{quotePreview(paste.text)}</span>
            <span className="file-chip-source" style={sourceColor ? agentStyle(sourceColor) : undefined}>
              {quoteChipSource(quote)}
            </span>
          </>
        ) : (
          pasteChipLabel(paste.lines)
        )}
      </button>
      <button
        type="button"
        className="file-chip-remove"
        aria-label={quote ? `Remove selection from ${quoteChipSource(quote)}` : "Remove pasted text"}
        onClick={onRemove}
      >
        ×
      </button>
      <PastePopover open={open} onClose={onClose} label={previewLabel} chipRef={chipRef}>
        {quote ? (
          <>
            <span className="paste-popover-source" style={sourceColor ? agentStyle(sourceColor) : undefined}>
              {quote}
            </span>
            {"\n\n"}
          </>
        ) : null}
        {paste.text}
      </PastePopover>
    </span>
  );
}
