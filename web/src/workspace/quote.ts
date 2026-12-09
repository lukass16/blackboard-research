/**
 * Highlighted text added to the composer with Ctrl+L (Cmd+L on macOS).
 * The chip is a paste. The next send attaches it the same way as a long clipboard drop.
 */
import { fileName } from "./chat";

/** One node on the way up from a highlight. Tests build this without a document. */
export type QuoteAnchor = {
  /** `data-quote-source` on this node: an agent name or a file path. */
  quoteSource?: string;
  /** The highlight sits in the composer, so the shortcut only focuses. */
  composer?: boolean;
  parent: QuoteAnchor | null;
};

/** Text to attach, and where it was highlighted. */
export type Quote = { text: string; source: string };

/** Characters on the chip before the rest waits in the popover. */
const PREVIEW_CHARS = 42;

/** Ctrl+L or Cmd+L, with no Shift or Alt. Repeat keydowns do not stack another chip. */
export function isQuoteShortcut(event: {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  repeat?: boolean;
}): boolean {
  if (event.repeat || event.altKey || event.shiftKey) return false;
  if (!(event.metaKey || event.ctrlKey)) return false;
  return event.key.toLowerCase() === "l";
}

/** Nearest labeled region, and whether the highlight is inside the composer. */
export function nearestQuote(anchor: QuoteAnchor | null): { source?: string; inComposer: boolean } {
  let source: string | undefined;
  let inComposer = false;
  for (let node = anchor; node; node = node.parent) {
    if (!source && node.quoteSource) source = node.quoteSource;
    if (node.composer) inComposer = true;
  }
  return { source, inComposer };
}

/**
 * A highlight becomes a quote. Blank text does not.
 * A highlight inside the composer does not either: that text is already the draft.
 */
export function quoteFromSelection(
  raw: string,
  anchor: QuoteAnchor | null,
  inComposerField = false,
): Quote | undefined {
  const located = nearestQuote(anchor);
  const text = raw.replace(/\u00a0/g, " ").trim();
  if (located.inComposer || inComposerField || !text) return undefined;
  return { text, source: located.source?.trim() || "Selection" };
}

/** One line for the chip. The popover keeps the original breaks. */
export function quotePreview(text: string, max = PREVIEW_CHARS): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  return `${flat.slice(0, max - 1)}…`;
}

/** File name on the chip. An agent name has no slash, so it stays whole. */
export function quoteChipSource(source: string): string {
  return source.includes("/") || source.includes("\\") ? fileName(source) : source;
}

/** Paste body for `channel/send`. A quote names where the highlight came from. */
export function pasteInbound(text: string, source?: string): { kind: "paste"; text: string } {
  return { kind: "paste", text: source ? `From ${source}:\n${text}` : text };
}

/** DOM node under the caret → the chain `quoteFromSelection` walks. */
export function anchorFromNode(node: Node | null): QuoteAnchor | null {
  let current: Element | null = node instanceof Element ? node : (node?.parentElement ?? null);
  const els: Element[] = [];
  while (current) {
    els.push(current);
    current = current.parentElement;
  }
  let parent: QuoteAnchor | null = null;
  for (let index = els.length - 1; index >= 0; index--) {
    const el = els[index];
    if (!el) continue;
    parent = {
      quoteSource: el.getAttribute("data-quote-source") || undefined,
      composer: el.classList.contains("composer"),
      parent,
    };
  }
  return parent;
}
